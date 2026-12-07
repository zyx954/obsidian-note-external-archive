export interface NoteExternalArchiveSettings {
	archiveRootPath: string;
	archiveFolderSuffix: string;
	keepFolderStructure: boolean;
	archiveFolderRecursive: boolean;
	createPointerNotes: boolean;
	pointerFolder: string;
	pointerPrefix: string;
}

export interface ArchiveOneOptions {
	batchId?: string;
	reason?: string;
	archivePath?: string;
	now?: Date;
	/** All source paths in this run; references from these paths are internal. */
	archivedPaths?: ReadonlySet<string>;
	/** Frozen before the run starts so batch renames cannot change the decision. */
	pointerPlan?: PointerPlan | null;
}

export interface PointerPlan {
	externalReferrers: string[];
	pointerPath: string;
}

export type ArchiveSuccessStatus =
	| "archived"
	| "deduplicated"
	| "versioned";

export interface ArchiveResult {
	originalPath: string;
	archivePath: string;
	title: string;
	status: ArchiveSuccessStatus;
}

export interface ArchiveOneResult {
	success: boolean;
	originalPath: string;
	archivePath?: string;
	title: string;
	reason: string;
	status?: ArchiveSuccessStatus;
	error?: string;
	warning?: string;
	pointerPath?: string;
}

export interface BatchArchiveItem {
	file: import("obsidian").TFile;
	reason: string;
	pointerPlan?: PointerPlan | null;
}

export type BatchCommandType =
	| "Archive selected folder"
	| "Archive folder by path"
	| "Archive selection";

export interface BatchArchiveContext {
	sourceFolderPath?: string;
	/** Folder roots explicitly selected for a multi-selection archive. */
	sourceFolderPaths?: string[];
	/** The original number of Explorer items selected, before expansion. */
	selectedItemCount?: number;
	selectionSource?:
		| import("./folder-selection").FolderSelectionSource
		| "files-menu"
		| "file-menu";
	archiveRootPath: string;
	vaultName: string;
	archiveFolderSuffix: string;
	keepFolderStructure: boolean;
	recursive: boolean;
	/** Folder batch: move all file types, not only Markdown. */
	includeAllFileTypes?: boolean;
}
