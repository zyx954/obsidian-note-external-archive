import type { App } from "obsidian";
import { Notice } from "obsidian";
import type { ArchiveResult, NoteExternalArchiveSettings } from "./types";
import {
	archiveOneMarkdownFile,
	ensureArchiveRootReady,
} from "./single-archive";
import { removeEmptyFoldersFromFilePaths } from "./empty-folder-cleanup";
import { confirmDestructive } from "./confirm-destructive";
import {
	ensureDirectoryExists,
	getActiveMarkdownFile,
	getFolderPathFromFilePath,
	normalizeAbsolutePath,
	resolveArchiveDestinationPath,
} from "./utils";
import { existsSync } from "node:fs";
import {
	createPointerPlan,
	isPathInPointerFolder,
} from "./pointer-note";

export async function archiveCurrentNote(
	app: App,
	settings: NoteExternalArchiveSettings,
): Promise<ArchiveResult | null> {
	const file = getActiveMarkdownFile(app);
	if (!file) {
		new Notice("No active Markdown note to archive.");
		return null;
	}

	const archiveRootPath = await ensureArchiveRootReady(settings);
	if (!archiveRootPath) {
		return null;
	}

	// Resolve the destination first, show it in the confirmation dialog, then pass
	// it as options.archivePath so the path shown is exactly the path written.
	const archivePath = resolveArchiveDestinationPath(
		archiveRootPath,
		app.vault.getName(),
		settings.archiveFolderSuffix,
		file.path,
		settings.keepFolderStructure,
	);
	const pointerPlan = createPointerPlan(
		app,
		settings,
		file,
		new Set([file.path]),
	);
	const confirmationItems = [
		`File: ${file.name}`,
		`Archive destination: ${archivePath}`,
	];
	if (pointerPlan) {
		confirmationItems.push(
			`Linked from ${pointerPlan.externalReferrers.length} note(s) → a pointer note will be created at \`${pointerPlan.pointerPath}\``,
			"Removal: source will not be trashed; the verified archive copy is the recovery source",
		);
	} else {
		confirmationItems.push(
			"Removal: moved to trash (follows your Obsidian trash preference)",
		);
	}

	const confirmed = await confirmDestructive(app, {
		title: "Archive current note",
		detail: "This moves the note out of the vault. Check the details below.",
		confirmText: "Archive note",
		items: confirmationItems,
	});
	if (!confirmed) {
		return null;
	}

	const result = await archiveOneMarkdownFile(app, settings, file, {
		reason: "other",
		batchId: "",
		archivePath,
		pointerPlan,
	});

	if (!result.success) {
		new Notice(`Archive failed: ${result.error ?? "unknown error"}`);
		return null;
	}

	if (result.warning && !result.pointerPath) {
		new Notice(
			`Archived externally, but removing original note failed: ${result.warning}`,
		);
		return null;
	}

	// Only remove the direct parent folder emptied by this archive; never climb above it.
	const removedFolders = isPathInPointerFolder(
		result.originalPath,
		settings.pointerFolder,
	)
		? []
		: await removeEmptyFoldersFromFilePaths(
				app,
				[result.originalPath],
				getFolderPathFromFilePath(result.originalPath),
			);
	let notice = `Archived: ${result.originalPath}`;
	if (result.status === "deduplicated") {
		notice += " — deduplicated (identical copy already archived)";
	} else if (result.status === "versioned") {
		notice += " — previous archived version saved to _versions";
	}
	if (result.pointerPath) {
		notice += ` — 1 pointer created at ${result.pointerPath}; source was not trashed and the verified archive copy is the recovery source`;
	}
	if (result.warning) {
		notice += ` — warning: ${result.warning}`;
	}
	if (removedFolders.length > 0) {
		notice += ` (removed ${removedFolders.length} empty folder(s))`;
	}
	new Notice(notice);
	const archivedPath = result.archivePath;
	if (archivedPath) {
		void openExternalFolder(archivedPath, settings);
	} else {
		void openArchiveRoot(settings);
	}
	return {
		originalPath: result.originalPath,
		archivePath: archivedPath ?? "",
		title: result.title,
		status: result.status ?? "archived",
	};
}

export async function openArchiveRoot(
	settings: NoteExternalArchiveSettings,
): Promise<void> {
	const archiveRootPath = normalizeAbsolutePath(settings.archiveRootPath);
	if (!archiveRootPath) {
		new Notice(
			"Archive root path is not configured. Open Note External Archive settings.",
		);
		return;
	}

	try {
		if (!existsSync(archiveRootPath)) {
			ensureDirectoryExists(archiveRootPath);
		}
		const { shell } = require("electron") as {
			shell: { openPath: (path: string) => Promise<string> };
		};
		const result = await shell.openPath(archiveRootPath);
		if (result) {
			new Notice(`Failed to open archive root: ${result}`);
		}
	} catch (error) {
		new Notice(`Failed to open archive root: ${String(error)}`);
	}
}

/** Open the parent folder of a file path; fall back to the archive root if the path is invalid. */
export async function openExternalFolder(
	absoluteFilePath: string,
	settings: NoteExternalArchiveSettings,
): Promise<void> {
	const folderPath = absoluteFilePath.includes("/")
		? absoluteFilePath.slice(0, absoluteFilePath.lastIndexOf("/"))
		: "";

	const target = folderPath || normalizeAbsolutePath(settings.archiveRootPath);
	if (!target) {
		return;
	}

	try {
		if (!existsSync(target)) {
			ensureDirectoryExists(target);
		}
		const { shell } = require("electron") as {
			shell: { openPath: (path: string) => Promise<string> };
		};
		void shell.openPath(target);
	} catch {
		void openArchiveRoot(settings);
	}
}
