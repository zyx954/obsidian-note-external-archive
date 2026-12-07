import {
	copyFile,
	readFile,
	rename,
	unlink,
	writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import type { App, TFile } from "obsidian";
import { Notice } from "obsidian";

import type {
	ArchiveOneOptions,
	ArchiveOneResult,
	NoteExternalArchiveSettings,
} from "./types";
import {
	buildPointerContent,
	createPointerPlan,
	preparePointerParent,
	resolveAvailablePointerPath,
} from "./pointer-note";
import {
	ensureDirectoryExists,
	ensureParentDirectoryExists,
	normalizeAbsolutePath,
	noteTitleFromPath,
	resolveArchiveDestinationPath,
	resolveArchiveVersionPath,
} from "./utils";

export interface ArchiveFileOperations {
	readFile(path: string): Promise<Buffer>;
	writeFile(path: string, content: Buffer): Promise<void>;
	rename(source: string, destination: string): Promise<void>;
	copyFile(source: string, destination: string): Promise<void>;
	unlink(path: string): Promise<void>;
}

const nodeArchiveFileOperations: ArchiveFileOperations = {
	readFile: (path) => readFile(path),
	writeFile: (path, content) => writeFile(path, content),
	rename,
	copyFile,
	unlink,
};

const reservedVersionPaths = new Set<string>();
const destinationLocks = new Map<string, Promise<void>>();

async function acquireDestinationLock(
	archivePath: string,
): Promise<() => void> {
	const previous = destinationLocks.get(archivePath) ?? Promise.resolve();
	let releaseCurrent = (): void => undefined;
	const current = new Promise<void>((resolve) => {
		releaseCurrent = resolve;
	});
	const tail = previous.then(() => current);
	destinationLocks.set(archivePath, tail);
	await previous;
	return () => {
		releaseCurrent();
		if (destinationLocks.get(archivePath) === tail) {
			destinationLocks.delete(archivePath);
		}
	};
}

function errorCode(error: unknown): string | undefined {
	if (typeof error !== "object" || error === null || !("code" in error)) {
		return undefined;
	}
	return String((error as { code?: unknown }).code);
}

function reserveVersionPath(
	archiveRootPath: string,
	vaultName: string,
	archiveFolderSuffix: string,
	originalPath: string,
	keepFolderStructure: boolean,
	now: Date,
): string {
	let collisionIndex = 1;
	let candidate = resolveArchiveVersionPath(
		archiveRootPath,
		vaultName,
		archiveFolderSuffix,
		originalPath,
		keepFolderStructure,
		now,
		collisionIndex,
	);
	while (existsSync(candidate) || reservedVersionPaths.has(candidate)) {
		collisionIndex += 1;
		candidate = resolveArchiveVersionPath(
			archiveRootPath,
			vaultName,
			archiveFolderSuffix,
			originalPath,
			keepFolderStructure,
			now,
			collisionIndex,
		);
	}
	reservedVersionPaths.add(candidate);
	return candidate;
}

async function moveFileWithVerification(
	source: string,
	destination: string,
	expectedContent: Buffer,
	io: ArchiveFileOperations,
): Promise<void> {
	ensureParentDirectoryExists(destination);
	try {
		await io.rename(source, destination);
	} catch (error) {
		if (errorCode(error) !== "EXDEV") {
			throw error;
		}

		try {
			await io.copyFile(source, destination);
			const copiedContent = await io.readFile(destination);
			if (!copiedContent.equals(expectedContent)) {
				throw new Error("verification failed after cross-device copy");
			}
			await io.unlink(source);
		} catch (copyError) {
			try {
				if (existsSync(destination)) {
					await io.unlink(destination);
				}
			} catch {
				// Preserve the original copy/move error as the primary signal.
			}
			throw copyError;
		}
	}

	if (!existsSync(destination) || existsSync(source)) {
		throw new Error("verification failed after version move");
	}
	const movedContent = await io.readFile(destination);
	if (!movedContent.equals(expectedContent)) {
		throw new Error("byte verification failed after version move");
	}
}

async function restoreVersionToDestination(
	versionPath: string,
	archivePath: string,
	oldContent: Buffer,
	io: ArchiveFileOperations,
): Promise<void> {
	if (existsSync(archivePath)) {
		await io.unlink(archivePath);
	}
	await moveFileWithVerification(versionPath, archivePath, oldContent, io);
}

export async function ensureArchiveRootReady(
	settings: NoteExternalArchiveSettings
): Promise<string | null> {
	const archiveRootPath = normalizeAbsolutePath(settings.archiveRootPath);
	if (!archiveRootPath) {
		new Notice(
			"Archive root path is not configured. Open Archive Outside Vault settings."
		);
		return null;
	}

	try {
		if (!existsSync(archiveRootPath)) {
			ensureDirectoryExists(archiveRootPath);
		}
	} catch (error) {
		new Notice(`Failed to create archive root: ${String(error)}`);
		return null;
	}

	return archiveRootPath;
}

export async function archiveOneVaultFile(
	app: App,
	settings: NoteExternalArchiveSettings,
	file: TFile,
	options: ArchiveOneOptions = {},
	io: ArchiveFileOperations = nodeArchiveFileOperations,
): Promise<ArchiveOneResult> {
	const archiveRootPath = normalizeAbsolutePath(settings.archiveRootPath);
	const originalPath = file.path;
	const title = noteTitleFromPath(originalPath);
	const reason = options.reason?.trim() || "other";
	const now = options.now ?? new Date();
	const vaultName = app.vault.getName();
	// Freeze the referrer decision before the archive copy or any vault move.
	const pointerPlan =
		options.pointerPlan === undefined
			? createPointerPlan(
				app,
				settings,
				file,
				options.archivedPaths ?? new Set([originalPath]),
			)
			: options.pointerPlan;

	const archivePath =
		options.archivePath ??
		resolveArchiveDestinationPath(
			archiveRootPath,
			vaultName,
			settings.archiveFolderSuffix,
			originalPath,
			settings.keepFolderStructure
		);
	const releaseDestinationLock = await acquireDestinationLock(archivePath);

	try {
	let content: Buffer;
	try {
		content = Buffer.from(await app.vault.readBinary(file));
	} catch (error) {
		return {
			success: false,
			originalPath,
			title,
			reason,
			error: `read failed: ${String(error)}`,
		};
	}

	let status: "archived" | "deduplicated" | "versioned" = "archived";
	let versionPath: string | undefined;
	let oldContent: Buffer | undefined;
	let versionMoved = false;
	try {
		ensureParentDirectoryExists(archivePath);
		if (existsSync(archivePath)) {
			oldContent = await io.readFile(archivePath);
			if (oldContent.equals(content)) {
				status = "deduplicated";
			} else {
				versionPath = reserveVersionPath(
					archiveRootPath,
					vaultName,
					settings.archiveFolderSuffix,
					originalPath,
					settings.keepFolderStructure,
					now,
				);
				try {
					await moveFileWithVerification(
						archivePath,
						versionPath,
						oldContent,
						io,
					);
					versionMoved = true;
				} catch (error) {
					versionMoved =
						existsSync(versionPath) && !existsSync(archivePath);
					throw error;
				}
				status = "versioned";
			}
		}

		if (status !== "deduplicated") {
			await io.writeFile(archivePath, content);
			const writtenContent = await io.readFile(archivePath);
			if (!writtenContent.equals(content)) {
				throw new Error("verification failed after write");
			}
		}
	} catch (error) {
		let restoreError: unknown;
		if (versionMoved && versionPath && oldContent) {
			try {
				await restoreVersionToDestination(
					versionPath,
					archivePath,
					oldContent,
					io,
				);
			} catch (caughtRestoreError) {
				restoreError = caughtRestoreError;
			}
		}
		const restoreDetail = versionMoved
			? restoreError
				? `; restore failed: ${String(restoreError)}`
				: "; previous archived version restored"
			: "";
		return {
			success: false,
			originalPath,
			title,
			reason,
			error: `archive failed: ${String(error)}${restoreDetail}`,
		};
	} finally {
		if (versionPath) {
			reservedVersionPaths.delete(versionPath);
		}
	}

	// The read-back byte comparison above must pass before the source is touched.
	if (pointerPlan) {
		let pointerPath = pointerPlan.pointerPath;
		// The preview path can become occupied while the confirm dialog is open.
		if (app.vault.getAbstractFileByPath(pointerPath)) {
			pointerPath = resolveAvailablePointerPath(app, settings, originalPath);
		}
		try {
			await preparePointerParent(app, pointerPath);
			await app.fileManager.renameFile(file, pointerPath);
		} catch (error) {
			return {
				success: false,
				originalPath,
				archivePath,
				title,
				reason,
				status,
				error: `pointer rename failed (archive copy retained): ${String(error)}`,
			};
		}

		try {
			await app.vault.modify(
				file,
				buildPointerContent({
					originalPath,
					archivePath,
					vaultName,
					archivedAt: now,
					prefix: settings.pointerPrefix,
				}),
			);
		} catch (error) {
			return {
				success: true,
				originalPath,
				archivePath,
				title,
				reason,
				status,
				pointerPath,
				warning: `pointer content update failed; original content remains at ${pointerPath}: ${String(error)}`,
			};
		}

		return {
			success: true,
			originalPath,
			archivePath,
			title,
			reason,
			status,
			pointerPath,
		};
	}

	// No external referrers: preserve the v0.9 trash behavior.
	try {
		await app.fileManager.trashFile(file);
	} catch (error) {
		return {
			success: true,
			originalPath,
			archivePath,
			title,
			reason,
			status,
			warning: `delete failed: ${String(error)}`,
		};
	}

	return {
		success: true,
		originalPath,
		archivePath,
		title,
		reason,
		status,
	};
	} finally {
		releaseDestinationLock();
	}
}

export async function archiveOneMarkdownFile(
	app: App,
	settings: NoteExternalArchiveSettings,
	file: TFile,
	options: ArchiveOneOptions = {}
): Promise<ArchiveOneResult> {
	if (file.extension !== "md") {
		return {
			success: false,
			originalPath: file.path,
			title: noteTitleFromPath(file.path),
			reason: options.reason?.trim() || "other",
			error: "not a Markdown file",
		};
	}

	return archiveOneVaultFile(app, settings, file, options);
}
