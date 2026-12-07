import type { App } from "obsidian";
import { TFolder } from "obsidian";
import { getFolderPathFromActiveFile } from "./utils";

interface FileExplorerViewLike {
	selectedFiles?: string[];
}

export type FolderSelectionSource =
	| "file-explorer"
	| "active-note"
	| "manual-input"
	| "context-menu";

export function normalizeVaultFolderInput(input: string): string {
	return input.trim().replace(/^\/+|\/+$/g, "");
}

export function validateVaultFolderInput(input: string): string | null {
	const folderPath = normalizeVaultFolderInput(input);
	if (folderPath.includes("..")) {
		return "Folder path cannot contain ..";
	}
	return null;
}

export interface ResolvedArchiveFolder {
	folderPath: string;
	source: FolderSelectionSource;
}

export function getSelectedFolderFromExplorer(app: App): string | null {
	const leaves = app.workspace.getLeavesOfType("file-explorer");
	if (leaves.length === 0) {
		return null;
	}

	const view = leaves[0].view as FileExplorerViewLike;
	const selected = view.selectedFiles ?? [];
	if (selected.length === 0) {
		return null;
	}

	const folderPaths: string[] = [];
	for (const path of selected) {
		const abstract = app.vault.getAbstractFileByPath(path);
		if (abstract instanceof TFolder) {
			folderPaths.push(abstract.path);
		}
	}

	if (folderPaths.length === 1) {
		return folderPaths[0];
	}

	return null;
}

export function resolveArchiveFolder(app: App): ResolvedArchiveFolder | null {
	const fromExplorer = getSelectedFolderFromExplorer(app);
	if (fromExplorer !== null) {
		return { folderPath: fromExplorer, source: "file-explorer" };
	}

	const fromActiveNote = getFolderPathFromActiveFile(app);
	if (fromActiveNote !== null) {
		return { folderPath: fromActiveNote, source: "active-note" };
	}

	return null;
}

export function formatFolderLabel(folderPath: string): string {
	return folderPath || "(vault root)";
}
