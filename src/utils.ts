import { mkdirSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { App, TFile } from "obsidian";

export function getActiveMarkdownFile(app: App): TFile | null {
	const file = app.workspace.getActiveFile();
	if (!file || file.extension !== "md") {
		return null;
	}
	return file;
}

export function normalizeAbsolutePath(pathValue: string): string {
	const trimmed = pathValue.trim();
	if (!trimmed) {
		return "";
	}
	return resolve(trimmed);
}

export function formatArchiveTimestamp(date: Date): string {
	const pad = (value: number, length = 2): string =>
		String(value).padStart(length, "0");
	return [
		date.getFullYear(),
		pad(date.getMonth() + 1),
		pad(date.getDate()),
		"_",
		pad(date.getHours()),
		pad(date.getMinutes()),
	].join("");
}

/** Per-vault mirror root for normal (non-AI) archived files. */
export function resolveVaultArchiveRoot(
	archiveRootPath: string,
	vaultName: string,
	archiveFolderSuffix: string,
): string {
	return join(
		normalizeAbsolutePath(archiveRootPath),
		`${vaultName}${archiveFolderSuffix}`,
	);
}

export function resolveArchiveDestinationPath(
	archiveRootPath: string,
	vaultName: string,
	archiveFolderSuffix: string,
	originalPath: string,
	keepFolderStructure: boolean
): string {
	const relativePath = keepFolderStructure
		? originalPath
		: basename(originalPath);
	return join(
		resolveVaultArchiveRoot(archiveRootPath, vaultName, archiveFolderSuffix),
		relativePath,
	);
}

export function formatArchiveVersionTimestamp(date: Date): string {
	const pad = (value: number): string => String(value).padStart(2, "0");
	return [
		date.getFullYear(),
		pad(date.getMonth() + 1),
		pad(date.getDate()),
		"_",
		pad(date.getHours()),
		pad(date.getMinutes()),
		pad(date.getSeconds()),
	].join("");
}

export function resolveArchiveVersionPath(
	archiveRootPath: string,
	vaultName: string,
	archiveFolderSuffix: string,
	originalPath: string,
	keepFolderStructure: boolean,
	now: Date,
	collisionIndex = 1
): string {
	const relativePath = keepFolderStructure
		? originalPath
		: basename(originalPath);
	const directory = dirname(relativePath);
	const filename = basename(relativePath);
	const extension = extname(filename);
	const stem = basename(filename, extension);
	const collisionSuffix = collisionIndex > 1 ? `-${collisionIndex}` : "";
	const versionFilename = `${stem}__v_${formatArchiveVersionTimestamp(now)}${collisionSuffix}${extension}`;
	return join(
		resolveVaultArchiveRoot(archiveRootPath, vaultName, archiveFolderSuffix),
		"_versions",
		directory === "." ? "" : directory,
		versionFilename
	);
}

export function ensureDirectoryExists(dirPath: string): void {
	mkdirSync(dirPath, { recursive: true });
}

export function ensureParentDirectoryExists(filePath: string): void {
	ensureDirectoryExists(dirname(filePath));
}

export function noteTitleFromPath(filePath: string): string {
	return basename(filePath, extname(filePath));
}

export function generateBatchId(now = new Date()): string {
	const suffix = Math.random().toString(36).slice(2, 8);
	return `batch_${formatArchiveTimestamp(now)}_${suffix}`;
}

export function getFolderPathFromActiveFile(app: App): string | null {
	const file = getActiveMarkdownFile(app);
	if (!file) {
		return null;
	}
	return getFolderPathFromFilePath(file.path);
}

export function getFolderPathFromFilePath(filePath: string): string {
	const parts = filePath.split("/");
	if (parts.length <= 1) {
		return "";
	}
	parts.pop();
	return parts.join("/");
}

export function isDirectMarkdownChild(
	filePath: string,
	folderPath: string
): boolean {
	if (folderPath === "") {
		return !filePath.includes("/");
	}
	if (!filePath.startsWith(`${folderPath}/`)) {
		return false;
	}
	const remainder = filePath.slice(folderPath.length + 1);
	return remainder.length > 0 && !remainder.includes("/");
}

export function isRecursiveMarkdownChild(
	filePath: string,
	folderPath: string
): boolean {
	if (folderPath === "") {
		return true;
	}
	return filePath === folderPath || filePath.startsWith(`${folderPath}/`);
}

/** All vault files under a folder (Markdown, attachments, canvas, etc.). */
export function collectFilesInFolder(
	app: App,
	folderPath: string,
	recursive: boolean
): TFile[] {
	return app.vault.getFiles().filter((file) => {
		if (recursive) {
			return isRecursiveMarkdownChild(file.path, folderPath);
		}
		return isDirectMarkdownChild(file.path, folderPath);
	});
}

export function countFilesBreakdown(
	files: TFile[],
	folderPath: string,
	recursive: boolean
): {
	total: number;
	direct: number;
	nested: number;
	markdownCount: number;
	otherCount: number;
} {
	const base = countMarkdownBreakdown(files, folderPath, recursive);
	const markdownCount = files.filter((file) => file.extension === "md").length;
	return {
		...base,
		markdownCount,
		otherCount: files.length - markdownCount,
	};
}

export function countMarkdownBreakdown(
	files: TFile[],
	folderPath: string,
	recursive: boolean
): { total: number; direct: number; nested: number } {
	const direct = files.filter((file) =>
		isDirectMarkdownChild(file.path, folderPath)
	).length;
	if (!recursive) {
		return { total: direct, direct, nested: 0 };
	}
	return {
		total: files.length,
		direct,
		nested: files.length - direct,
	};
}

export function formatDurationMs(durationMs: number): string {
	if (durationMs < 1000) {
		return `${durationMs} ms`;
	}
	return `${(durationMs / 1000).toFixed(1)} s`;
}
