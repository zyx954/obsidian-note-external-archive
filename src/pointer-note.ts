import type { App, TFile } from "obsidian";
import type {
	NoteExternalArchiveSettings,
	PointerPlan,
} from "./types";
import { noteTitleFromPath } from "./utils";

export const DEFAULT_POINTER_FOLDER = "_migrated";
export const DEFAULT_POINTER_PREFIX = "📦";

const INVALID_POINTER_PREFIX = /[#^\[\]|\\\/:*?"<>]/;

export function isValidPointerPrefix(value: string): boolean {
	return !INVALID_POINTER_PREFIX.test(value);
}

export function normalizePointerFolder(value: string): string {
	const normalized = value.trim().replace(/^\/+|\/+$/g, "");
	return normalized || DEFAULT_POINTER_FOLDER;
}

export function isPathInPointerFolder(
	path: string,
	pointerFolder: string,
): boolean {
	const folder = normalizePointerFolder(pointerFolder);
	return isVaultPathInside(path, folder);
}

export function isVaultPathInside(path: string, folderPath: string): boolean {
	const pathValue = path.replace(/^\/+|\/+$/g, "");
	const folder = folderPath.replace(/^\/+|\/+$/g, "");
	return pathValue === folder || pathValue.startsWith(`${folder}/`);
}

export function getExternalReferrers(
	app: App,
	targetPath: string,
	archivedPaths: ReadonlySet<string>,
): string[] {
	const resolvedLinks = app.metadataCache.resolvedLinks ?? {};
	return Object.keys(resolvedLinks).filter(
		(sourcePath) =>
			!archivedPaths.has(sourcePath) &&
			(resolvedLinks[sourcePath]?.[targetPath] ?? 0) > 0,
	);
}

function pointerCandidate(
	settings: NoteExternalArchiveSettings,
	originalPath: string,
	collisionIndex: number,
): string {
	const parts = originalPath.split("/");
	const filename = parts.pop() ?? originalPath;
	const extensionIndex = filename.lastIndexOf(".");
	const hasExtension = extensionIndex > 0;
	const stem = hasExtension ? filename.slice(0, extensionIndex) : filename;
	const extension = hasExtension ? filename.slice(extensionIndex) : "";
	const suffix = collisionIndex > 1 ? ` (${collisionIndex})` : "";
	const pointerName = `${settings.pointerPrefix}${stem}${suffix}${extension}`;
	return [normalizePointerFolder(settings.pointerFolder), ...parts, pointerName]
		.filter(Boolean)
		.join("/");
}

export function resolveAvailablePointerPath(
	app: App,
	settings: NoteExternalArchiveSettings,
	originalPath: string,
): string {
	let collisionIndex = 1;
	let candidate = pointerCandidate(settings, originalPath, collisionIndex);
	while (app.vault.getAbstractFileByPath(candidate)) {
		collisionIndex += 1;
		candidate = pointerCandidate(settings, originalPath, collisionIndex);
	}
	return candidate;
}

export function createPointerPlan(
	app: App,
	settings: NoteExternalArchiveSettings,
	file: TFile,
	archivedPaths: ReadonlySet<string> = new Set([file.path]),
): PointerPlan | null {
	if (!settings.createPointerNotes || file.extension !== "md") {
		return null;
	}
	const externalReferrers = getExternalReferrers(
		app,
		file.path,
		archivedPaths,
	);
	if (externalReferrers.length === 0) {
		return null;
	}
	return {
		externalReferrers,
		pointerPath: resolveAvailablePointerPath(app, settings, file.path),
	};
}

async function ensureVaultFolder(app: App, folderPath: string): Promise<void> {
	if (!folderPath) {
		return;
	}
	let current = "";
	for (const segment of folderPath.split("/").filter(Boolean)) {
		current = current ? `${current}/${segment}` : segment;
		if (!app.vault.getAbstractFileByPath(current)) {
			try {
				await app.vault.createFolder(current);
			} catch (error) {
				// A concurrent pointer may have created the same parent.
				if (!app.vault.getAbstractFileByPath(current)) {
					throw error;
				}
			}
		}
	}
}

export async function preparePointerParent(
	app: App,
	pointerPath: string,
): Promise<void> {
	const slashIndex = pointerPath.lastIndexOf("/");
	await ensureVaultFolder(
		app,
		slashIndex >= 0 ? pointerPath.slice(0, slashIndex) : "",
	);
}

/** ISO 8601 timestamp in the user's local time zone, with an explicit offset. */
export function formatLocalIso(date: Date): string {
	const pad = (value: number, length = 2): string =>
		String(Math.abs(value)).padStart(length, "0");
	const offsetMinutes = -date.getTimezoneOffset();
	const sign = offsetMinutes >= 0 ? "+" : "-";
	return (
		`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
		`T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
		`.${pad(date.getMilliseconds(), 3)}` +
		`${sign}${pad(Math.trunc(offsetMinutes / 60))}:${pad(offsetMinutes % 60)}`
	);
}

export function buildPointerContent(options: {
	originalPath: string;
	archivePath: string;
	vaultName: string;
	archivedAt: Date;
	prefix: string;
}): string {
	const {
		originalPath,
		archivePath,
		vaultName,
		archivedAt,
		prefix,
	} = options;
	return [
		"---",
		"archived_pointer: true",
		`archived_from: ${JSON.stringify(originalPath)}`,
		`archived_to: ${JSON.stringify(archivePath)}`,
		`archived_vault: ${JSON.stringify(vaultName)}`,
		`archived_at: ${JSON.stringify(formatLocalIso(archivedAt))}`,
		"---",
		"",
		`# ${prefix} ${noteTitleFromPath(originalPath)}`,
		"",
		"> [!info] Moved to the external archive",
		`> Original path: \`${originalPath}\``,
		`> Archive location: \`${archivePath}\``,
		`> [Open in archive](obsidian://open?path=${encodeURIComponent(archivePath)})`,
		"",
	].join("\n");
}
