import type { App, TFile } from "obsidian";
import { Notice } from "obsidian";
import { openExternalFolder, openArchiveRoot } from "./archive-service";
import { ArchiveFolderPathModal } from "./archive-folder-path-modal";
import {
	FolderBatchPreviewModal,
	SelectionBatchPreviewModal,
} from "./batch-preview-modal";
import {
	removeEmptyFoldersFromFilePaths,
	removeEmptyFoldersUnderRoot,
} from "./empty-folder-cleanup";
import {
	formatFolderLabel,
	resolveArchiveFolder,
	type FolderSelectionSource,
} from "./folder-selection";
import {
	archiveOneVaultFile,
	ensureArchiveRootReady,
} from "./single-archive";
import type {
	ArchiveOneResult,
	BatchArchiveContext,
	BatchArchiveItem,
	BatchCommandType,
	NoteExternalArchiveSettings,
} from "./types";
import {
	collectFilesInFolder,
	countFilesBreakdown,
	formatDurationMs,
	generateBatchId,
	getFolderPathFromActiveFile,
	normalizeAbsolutePath,
} from "./utils";
import {
	createPointerPlan,
	getExternalReferrers,
	isPathInPointerFolder,
	isVaultPathInside,
	normalizePointerFolder,
} from "./pointer-note";

// ── concurrency helper ────────────────────────────────────────

const CONCURRENCY = 5;

export interface SelectionExpansion {
	files: TFile[];
	selectedFolderPaths: string[];
	selectedFolderCount: number;
	selectedFileCount: number;
	skippedPointerFiles: number;
	blockedVaultRoot: boolean;
}

/**
 * Expand Explorer paths into archiveable files without performing any mutation.
 * A selected folder follows the folder-batch recursion setting; selected files
 * are included directly.  Files under the pointer folder are deliberately out
 * of scope so an archive cannot consume its own link-preserving placeholders.
 */
export function expandSelection(
	app: App,
	settings: NoteExternalArchiveSettings,
	paths: string[],
): SelectionExpansion {
	if (paths.some((path) => path.trim() === "" || path.trim() === "/")) {
		return {
			files: [],
			selectedFolderPaths: [],
			selectedFolderCount: 0,
			selectedFileCount: 0,
			skippedPointerFiles: 0,
			blockedVaultRoot: true,
		};
	}

	const filesByPath = new Map<string, TFile>();
	const skippedPointerPaths = new Set<string>();
	const selectedFolderPaths: string[] = [];
	let selectedFolderCount = 0;
	let selectedFileCount = 0;
	for (const path of paths) {
		const folder = app.vault.getFolderByPath(path);
		const candidates = folder
			? collectFilesInFolder(app, path, settings.archiveFolderRecursive)
			: // Not a folder here, so any existing entry is a file.
				[app.vault.getAbstractFileByPath(path)].filter(
					(file): file is TFile => file !== null,
				);
		if (folder) {
			selectedFolderCount += 1;
			if (!isPathInPointerFolder(path, settings.pointerFolder)) {
				selectedFolderPaths.push(path);
			}
		} else {
			selectedFileCount += 1;
		}
		for (const file of candidates) {
			if (isPathInPointerFolder(file.path, settings.pointerFolder)) {
				skippedPointerPaths.add(file.path);
				continue;
			}
			filesByPath.set(file.path, file);
		}
	}

	return {
		files: [...filesByPath.values()],
		// Nested selected folders (A and A/B) are cleaned once, from the outermost root.
		selectedFolderPaths: [...new Set(selectedFolderPaths)].filter(
			(path, _index, all) =>
				!all.some((other) => other !== path && isVaultPathInside(path, other)),
		),
		selectedFolderCount,
		selectedFileCount,
		skippedPointerFiles: skippedPointerPaths.size,
		blockedVaultRoot: false,
	};
}

async function mapWithConcurrency<T, R>(
	items: T[],
	concurrency: number,
	fn: (item: T) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let nextIndex = 0;

	async function worker(): Promise<void> {
		while (nextIndex < items.length) {
			const index = nextIndex++;
			results[index] = await fn(items[index]);
		}
	}

	const workers: Promise<void>[] = [];
	for (let i = 0; i < Math.min(concurrency, items.length); i++) {
		workers.push(worker());
	}
	await Promise.all(workers);
	return results;
}

// ── batch execution engine ────────────────────────────────────

async function executeBatchArchive(
	app: App,
	settings: NoteExternalArchiveSettings,
	items: BatchArchiveItem[],
	commandType: BatchCommandType,
	batchId: string,
	context: BatchArchiveContext,
): Promise<void> {
	const startedAtMs = Date.now();
	const successes: ArchiveOneResult[] = [];
	const failures: ArchiveOneResult[] = [];

	const results = await mapWithConcurrency(items, CONCURRENCY, async (item) => {
		return archiveOneVaultFile(app, settings, item.file, {
			batchId,
			reason: item.reason,
			pointerPlan: item.pointerPlan,
		});
	});

	for (const result of results) {
		if (result.success && (!result.warning || result.pointerPath)) {
			successes.push(result);
		} else if (result.success && result.warning) {
			failures.push({ ...result, error: result.warning });
		} else {
			failures.push(result);
		}
	}

	const completedAtMs = Date.now();

	// ── empty-folder cleanup ──
	let removedEmptyFolders: string[] = [];
	try {
		if (commandType === "Archive selection") {
			const removed = new Set<string>();
			for (const sourceFolderPath of context.sourceFolderPaths ?? []) {
				if (isPathInPointerFolder(sourceFolderPath, settings.pointerFolder)) {
					continue;
				}
				const pointerFolderIsInSource = isVaultPathInside(
					normalizePointerFolder(settings.pointerFolder),
					sourceFolderPath,
				);
				const filesUnderRoot = successes
					.map((entry) => entry.originalPath)
					.filter((path) => isVaultPathInside(path, sourceFolderPath))
					.filter((path) => !isPathInPointerFolder(path, settings.pointerFolder));
				const removedForRoot = pointerFolderIsInSource
					? await removeEmptyFoldersFromFilePaths(app, filesUnderRoot, sourceFolderPath)
					: await removeEmptyFoldersUnderRoot(app, sourceFolderPath);
				for (const path of removedForRoot) {
					removed.add(path);
				}
			}
			removedEmptyFolders = [...removed];
		} else {
		const sourceFolderPath = context.sourceFolderPath;
		const sourceIsInPointerFolder =
			sourceFolderPath !== undefined &&
			isPathInPointerFolder(sourceFolderPath, settings.pointerFolder);
		const pointerFolderIsInSource =
			sourceFolderPath !== undefined &&
			isVaultPathInside(
				normalizePointerFolder(settings.pointerFolder),
				sourceFolderPath,
			);
		if (
			(commandType === "Archive selected folder" ||
				commandType === "Archive folder by path") &&
			sourceFolderPath !== undefined &&
			!sourceIsInPointerFolder &&
			!pointerFolderIsInSource
		) {
			removedEmptyFolders = await removeEmptyFoldersUnderRoot(
				app,
				sourceFolderPath,
			);
		} else if (
			sourceFolderPath !== undefined &&
			!sourceIsInPointerFolder &&
			pointerFolderIsInSource
		) {
			// Walk only original ancestors when the pointer tree sits under the
			// archived root; never enumerate or delete inside the pointer tree.
			removedEmptyFolders = await removeEmptyFoldersFromFilePaths(
				app,
				successes.map((entry) => entry.originalPath),
				sourceFolderPath,
			);
		} else if (successes.length > 0) {
			// No registered command reaches this branch today (both folder commands
			// take the removeEmptyFoldersUnderRoot path above). There is no named
			// boundary here, so an empty boundary means no folder is removed; this
			// prevents an unbounded climb toward the vault root.
			const cleanupPaths = successes
				.map((entry) => entry.originalPath)
				.filter(
					(path) =>
						!isPathInPointerFolder(path, settings.pointerFolder),
				);
			removedEmptyFolders = await removeEmptyFoldersFromFilePaths(
				app,
				cleanupPaths,
				"",
			);
		}
		}
	} catch {
		// non-fatal; archive already succeeded
	}

	// ── user notice ──
	const deleteWarnings = failures.filter((entry) =>
		entry.error?.startsWith("delete failed:"),
	).length;
	const hardFailures = failures.length - deleteWarnings;
	const deduplicated = successes.filter(
		(entry) => entry.status === "deduplicated",
	).length;
	const versioned = successes.filter(
		(entry) => entry.status === "versioned",
	).length;
	const pointers = successes.filter((entry) => entry.pointerPath).length;
	const pointerWarnings = successes.filter(
		(entry) => entry.pointerPath && entry.warning,
	).length;

	const duration = formatDurationMs(completedAtMs - startedAtMs);
	let summary = `Archived ${successes.length} file(s) in ${duration}`;
	if (
		(commandType === "Archive selected folder" ||
			commandType === "Archive folder by path") &&
		context.sourceFolderPath !== undefined
	) {
		summary += ` from ${formatFolderLabel(context.sourceFolderPath)}`;
	} else if (commandType === "Archive selection") {
		summary += ` from ${context.selectedItemCount ?? 0} selected item(s)`;
	}
	if (hardFailures > 0) {
		summary += `, ${hardFailures} failed`;
	}
	if (deleteWarnings > 0) {
		summary += `, ${deleteWarnings} delete warning(s)`;
	}
	if (deduplicated > 0) {
		summary += `, ${deduplicated} deduplicated`;
	}
	if (versioned > 0) {
		summary += `, ${versioned} versioned`;
	}
	if (pointers > 0) {
		summary += `, ${pointers} pointer(s)`;
	}
	if (pointerWarnings > 0) {
		summary += `, ${pointerWarnings} pointer warning(s)`;
	}
	if (removedEmptyFolders.length > 0) {
		summary += `, removed ${removedEmptyFolders.length} empty folder(s)`;
	}
	new Notice(summary, 8000);

	if (successes.length > 0 && successes[0].archivePath) {
		void openExternalFolder(successes[0].archivePath, settings);
	} else {
		void openArchiveRoot(settings);
	}
}

function openSelectionArchivePreview(
	app: App,
	settings: NoteExternalArchiveSettings,
	archiveRootPath: string,
	paths: string[],
	expansion: SelectionExpansion,
	source: "files-menu" | "file-menu",
): void {
	const files = expansion.files;
	const archivedPaths = new Set(files.map((file) => file.path));
	const items: BatchArchiveItem[] = files.map((file) => ({
		file,
		reason: "other",
		pointerPlan: createPointerPlan(app, settings, file, archivedPaths),
	}));
	const breakdown = countFilesBreakdown(files, "", true);
	const externalLinkedMarkdownCount = items.filter((item) => Boolean(item.pointerPlan)).length;
	const externalEmbeddedNonMarkdownCount = files.filter(
		(file) => file.extension !== "md" && getExternalReferrers(app, file.path, archivedPaths).length > 0,
	).length;
	const batchId = generateBatchId();
	const context: BatchArchiveContext = {
		sourceFolderPaths: expansion.selectedFolderPaths,
		selectedItemCount: paths.length,
		selectionSource: source,
		archiveRootPath,
		vaultName: app.vault.getName(),
		archiveFolderSuffix: settings.archiveFolderSuffix,
		keepFolderStructure: settings.keepFolderStructure,
		recursive: settings.archiveFolderRecursive,
		includeAllFileTypes: true,
	};

	new SelectionBatchPreviewModal(app, {
		selectedPaths: paths,
		selectedFolderCount: expansion.selectedFolderCount,
		selectedFileCount: expansion.selectedFileCount,
		fileCount: breakdown.total,
		markdownCount: breakdown.markdownCount,
		otherCount: breakdown.otherCount,
		skippedPointerFiles: expansion.skippedPointerFiles,
		archiveRootPath,
		vaultName: app.vault.getName(),
		archiveFolderSuffix: settings.archiveFolderSuffix,
		keepFolderStructure: settings.keepFolderStructure,
		batchId,
		externalLinkedMarkdownCount,
		externalEmbeddedNonMarkdownCount,
		pointerFolder: settings.pointerFolder,
		onConfirm: () => {
			void executeBatchArchive(app, settings, items, "Archive selection", batchId, context);
		},
	}).open();
}

// ── batch entry: folder ───────────────────────────────────────

function openFolderArchivePreview(
	app: App,
	settings: NoteExternalArchiveSettings,
	archiveRootPath: string,
	folderPath: string,
	selectionSource: FolderSelectionSource,
	commandType: Extract<
		BatchCommandType,
		"Archive selected folder" | "Archive folder by path"
	>,
): void {
	// An empty path means the vault root: collectFilesInFolder would target the
	// whole vault. This is the last guard for every folder archive entry point and
	// must run before files are collected.
	if (folderPath.trim() === "") {
		new Notice(
			"Blocked: the folder path is empty (the vault root). Continuing would archive the whole vault.",
		);
		return;
	}

	const recursive = settings.archiveFolderRecursive;
	const files = collectFilesInFolder(app, folderPath, recursive);
	if (files.length === 0) {
		new Notice(`No files found in ${formatFolderLabel(folderPath)}.`);
		return;
	}

	const breakdown = countFilesBreakdown(files, folderPath, recursive);
	const batchId = generateBatchId();
	const archivedPaths = new Set(files.map((file) => file.path));
	const items: BatchArchiveItem[] = files.map((file) => ({
		file,
		reason: "other",
		pointerPlan: createPointerPlan(app, settings, file, archivedPaths),
	}));
	const externalLinkedMarkdownCount = items.filter(
		(item) => Boolean(item.pointerPlan),
	).length;
	const externalEmbeddedNonMarkdownCount = files.filter(
		(file) =>
			file.extension !== "md" &&
			getExternalReferrers(app, file.path, archivedPaths).length > 0,
	).length;

	const context: BatchArchiveContext = {
		sourceFolderPath: folderPath,
		selectionSource,
		archiveRootPath,
		vaultName: app.vault.getName(),
		archiveFolderSuffix: settings.archiveFolderSuffix,
		keepFolderStructure: settings.keepFolderStructure,
		recursive,
		includeAllFileTypes: true,
	};

	new FolderBatchPreviewModal(app, {
		folderPath,
		selectionSource,
		fileCount: breakdown.total,
		markdownCount: breakdown.markdownCount,
		otherCount: breakdown.otherCount,
		directCount: breakdown.direct,
		nestedCount: breakdown.nested,
		recursive,
		archiveRootPath,
		vaultName: app.vault.getName(),
		archiveFolderSuffix: settings.archiveFolderSuffix,
		keepFolderStructure: settings.keepFolderStructure,
		batchId,
		externalLinkedMarkdownCount,
		externalEmbeddedNonMarkdownCount,
		pointerFolder: settings.pointerFolder,
		onConfirm: () => {
			void executeBatchArchive(
				app,
				settings,
				items,
				commandType,
				batchId,
				context,
			);
		},
	}).open();
}

// ── public entry points ───────────────────────────────────────

export async function archiveFolderAtPath(
	app: App,
	settings: NoteExternalArchiveSettings,
	folderPath: string,
	selectionSource: FolderSelectionSource,
): Promise<void> {
	const archiveRootPath = await ensureArchiveRootReady(settings);
	if (!archiveRootPath) {
		return;
	}

	openFolderArchivePreview(
		app,
		settings,
		archiveRootPath,
		folderPath,
		selectionSource,
		"Archive selected folder",
	);
}

export async function archiveSelection(
	app: App,
	settings: NoteExternalArchiveSettings,
	paths: string[],
	source: "files-menu" | "file-menu",
): Promise<void> {
	const expansion = expandSelection(app, settings, paths);
	if (expansion.blockedVaultRoot) {
		new Notice("Blocked: the selection includes the vault root. Continuing would archive the whole vault.");
		return;
	}
	if (expansion.files.length === 0) {
		new Notice("No files to archive in the selection.");
		return;
	}
	const archiveRootPath = await ensureArchiveRootReady(settings);
	if (!archiveRootPath) {
		return;
	}
	openSelectionArchivePreview(app, settings, archiveRootPath, paths, expansion, source);
}

export async function archiveCurrentFolder(
	app: App,
	settings: NoteExternalArchiveSettings,
): Promise<void> {
	const resolved = resolveArchiveFolder(app);
	if (!resolved) {
		new Notice(
			"Select a folder in the file explorer, or open a Markdown note in the target folder.",
		);
		return;
	}

	await archiveFolderAtPath(
		app,
		settings,
		resolved.folderPath,
		resolved.source,
	);
}

export async function archiveFolderByPath(
	app: App,
	settings: NoteExternalArchiveSettings,
): Promise<void> {
	const archiveRootPath = await ensureArchiveRootReady(settings);
	if (!archiveRootPath) {
		return;
	}

	const initialPath = getFolderPathFromActiveFile(app) ?? "";

	new ArchiveFolderPathModal(app, {
		initialPath,
		onSubmit: (folderPath) => {
			openFolderArchivePreview(
				app,
				settings,
				archiveRootPath,
				folderPath,
				"manual-input",
				"Archive folder by path",
			);
		},
	}).open();
}
