import type { App } from "obsidian";
import { TFolder } from "obsidian";
import { getFolderPathFromFilePath } from "./utils";

function collectFolderAndDescendants(folder: TFolder, out: TFolder[]): void {
	out.push(folder);
	for (const child of folder.children) {
		if (child instanceof TFolder) {
			collectFolderAndDescendants(child, out);
		}
	}
}

function parentFolderPath(folderPath: string): string | null {
	if (!folderPath) {
		return null;
	}
	if (!folderPath.includes("/")) {
		return "";
	}
	const parts = folderPath.split("/");
	parts.pop();
	return parts.join("/");
}

function normalizeFolderPath(folderPath: string): string {
	return folderPath.replace(/^\/+|\/+$/g, "");
}

/**
 * Collect ancestor folders of a file, deepest first, stopping at `boundaryPath`.
 *
 * `boundaryPath` is the highest folder (inclusive) this operation may clean up:
 * the climb stops there and never goes above it. Archiving `A/B/C/note.md` with
 * boundary `A/B/C` returns only `["A/B/C"]`, never B or A. An empty boundary
 * means no folder is cleaned up.
 */
function collectAncestorFolderPaths(
	filePath: string,
	boundaryPath: string
): string[] {
	const boundary = normalizeFolderPath(boundaryPath);
	if (boundary === "") {
		return [];
	}

	const folders: string[] = [];
	let current = getFolderPathFromFilePath(filePath);
	while (current !== null && current !== undefined && current !== "") {
		// Accept only the boundary itself or folders inside it. Once a level is
		// outside the boundary, the file is out of scope: stop immediately.
		if (current !== boundary && !current.startsWith(`${boundary}/`)) {
			break;
		}
		folders.push(current);
		if (current === boundary) {
			break;
		}
		const parent = parentFolderPath(current);
		if (parent === null || parent === current) {
			break;
		}
		current = parent;
	}
	return folders;
}

function sortFoldersDeepestFirst(folderPaths: string[]): string[] {
	return [...new Set(folderPaths)].sort((a, b) => b.length - a.length);
}

async function deleteIfEmpty(app: App, folderPath: string): Promise<boolean> {
	if (!folderPath) {
		return false;
	}
	const folder = app.vault.getFolderByPath(folderPath);
	if (!folder || folder.children.length > 0) {
		return false;
	}
	try {
		await app.vault.delete(folder, true);
		return true;
	} catch {
		return false;
	}
}

/** Remove empty folders under a archived folder root (deepest first). */
export async function removeEmptyFoldersUnderRoot(
	app: App,
	rootFolderPath: string
): Promise<string[]> {
	if (!rootFolderPath) {
		return [];
	}

	const root = app.vault.getFolderByPath(rootFolderPath);
	if (!root) {
		return [];
	}

	const folders: TFolder[] = [];
	collectFolderAndDescendants(root, folders);
	const removed: string[] = [];

	for (const folder of folders.sort((a, b) => b.path.length - a.path.length)) {
		if (await deleteIfEmpty(app, folder.path)) {
			removed.push(folder.path);
		}
	}

	return removed;
}

/**
 * Remove empty folders walking up from archived file paths, never above `boundaryPath`.
 *
 * `boundaryPath` is required: the highest vault-relative folder (inclusive) this
 * operation may clean up. Callers usually pass the archived file's direct parent,
 * so only the level emptied by the archive is removed, never the user's parents.
 */
export async function removeEmptyFoldersFromFilePaths(
	app: App,
	filePaths: string[],
	boundaryPath: string
): Promise<string[]> {
	const folderPaths = sortFoldersDeepestFirst(
		filePaths.flatMap((filePath) =>
			collectAncestorFolderPaths(filePath, boundaryPath)
		)
	);
	const removed: string[] = [];

	for (const folderPath of folderPaths) {
		if (await deleteIfEmpty(app, folderPath)) {
			removed.push(folderPath);
		}
	}

	return removed;
}
