import { App, Modal } from "obsidian";
import { formatFolderLabel } from "./folder-selection";
import type { FolderSelectionSource } from "./folder-selection";
import { resolveVaultArchiveRoot } from "./utils";
import { normalizePointerFolder } from "./pointer-note";

interface FolderPreviewOptions {
	folderPath: string;
	selectionSource: FolderSelectionSource;
	fileCount: number;
	markdownCount: number;
	otherCount: number;
	directCount: number;
	nestedCount: number;
	recursive: boolean;
	archiveRootPath: string;
	vaultName: string;
	archiveFolderSuffix: string;
	keepFolderStructure: boolean;
	batchId: string;
	externalLinkedMarkdownCount: number;
	externalEmbeddedNonMarkdownCount: number;
	pointerFolder: string;
	onConfirm: () => void;
}

interface SelectionPreviewOptions {
	selectedPaths: string[];
	selectedFolderCount: number;
	selectedFileCount: number;
	fileCount: number;
	markdownCount: number;
	otherCount: number;
	skippedPointerFiles: number;
	archiveRootPath: string;
	vaultName: string;
	archiveFolderSuffix: string;
	keepFolderStructure: boolean;
	batchId: string;
	externalLinkedMarkdownCount: number;
	externalEmbeddedNonMarkdownCount: number;
	pointerFolder: string;
	onConfirm: () => void;
}

export class FolderBatchPreviewModal extends Modal {
	constructor(
		app: App,
		private readonly options: FolderPreviewOptions
	) {
		super(app);
		this.titleEl.setText("Archive folder — preview");
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();

		const selectionLabel =
			this.options.selectionSource === "file-explorer"
				? "File explorer folder selection"
				: this.options.selectionSource === "manual-input"
					? "Manual folder path entry"
					: this.options.selectionSource === "context-menu"
						? "File explorer right-click menu"
						: "Active note folder (no folder selected in explorer)";

		contentEl.createEl("h3", { text: "Source folder" });
		contentEl.createEl("p", {
			text: formatFolderLabel(this.options.folderPath),
		});
		contentEl.createEl("p", {
			cls: "mod-muted",
			text: selectionLabel,
		});

		contentEl.createEl("h3", { text: "Will archive" });
		const countLines = [
			`${this.options.fileCount} file(s) total`,
			`- ${this.options.markdownCount} Markdown`,
			`- ${this.options.otherCount} other (attachments, canvas, etc.)`,
			this.options.recursive
				? `- ${this.options.directCount} in this folder (all types)`
				: `- direct files only (subfolders excluded)`,
		];
		if (this.options.recursive && this.options.nestedCount > 0) {
			countLines.push(`- ${this.options.nestedCount} in subfolders (all types)`);
		}
		contentEl.createEl("p", { text: countLines.join("\n") });
		if (this.options.externalLinkedMarkdownCount > 0) {
			contentEl.createEl("p", {
				text: `Notes linked from outside: ${this.options.externalLinkedMarkdownCount} (pointer notes will be created in \`${normalizePointerFolder(this.options.pointerFolder)}/\`)`,
			});
		}
		if (this.options.externalEmbeddedNonMarkdownCount > 0) {
			contentEl.createEl("p", {
				text: `Non-Markdown files embedded from outside: ${this.options.externalEmbeddedNonMarkdownCount} (these embeds will break)`,
			});
		}

		contentEl.createEl("h3", { text: "Destination" });
		contentEl.createEl("p", {
			text: [
				`Archive root: ${this.options.archiveRootPath}`,
				`Files destination: ${resolveVaultArchiveRoot(this.options.archiveRootPath, this.options.vaultName, this.options.archiveFolderSuffix)}/`,
				this.options.keepFolderStructure
					? `Path pattern: .../${this.options.vaultName}${this.options.archiveFolderSuffix}/<vault-relative-path> (all file types)`
					: `Path pattern: .../${this.options.vaultName}${this.options.archiveFolderSuffix}/<filename> (all file types)`,
				`Include subfolders: ${this.options.recursive ? "yes" : "no"}`,
			].join("\n"),
		});

		contentEl.createEl("p", {
			cls: "mod-muted",
			text: "All files in scope are archived. Linked Markdown notes are renamed to pointer paths so Obsidian rewrites their links; their verified archive copies are the recovery source. Other originals move to trash (follows your Obsidian trash preference). There is no undo log — keep your own copy if the files matter.",
		});

		const details = contentEl.createEl("details");
		details.createEl("summary", { text: "Advanced: batch ID" });
		details.createEl("p", {
			text: this.options.batchId,
			cls: "mod-muted",
		});

		const buttonRow = contentEl.createDiv({ cls: "modal-button-container" });
		buttonRow
			.createEl("button", { text: "Cancel", cls: "mod-warning" })
			.addEventListener("click", () => this.close());
		buttonRow
			.createEl("button", { text: "Archive folder", cls: "mod-cta" })
			.addEventListener("click", () => {
				this.close();
				this.options.onConfirm();
			});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export class SelectionBatchPreviewModal extends Modal {
	constructor(
		app: App,
		private readonly options: SelectionPreviewOptions,
	) {
		super(app);
		this.titleEl.setText("Archive selection — preview");
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("h3", { text: "Selected items" });
		contentEl.createEl("p", {
			text: `${this.options.selectedFolderCount} folder(s), ${this.options.selectedFileCount} file(s)`,
		});
		const list = contentEl.createEl("ul");
		for (const path of this.options.selectedPaths.slice(0, 10)) {
			list.createEl("li", { text: path || "/" });
		}
		if (this.options.selectedPaths.length > 10) {
			list.createEl("li", {
				text: `… and ${this.options.selectedPaths.length - 10} more`,
			});
		}

		contentEl.createEl("h3", { text: "Will archive" });
		const countLines = [
			`${this.options.fileCount} file(s) total`,
			`- ${this.options.markdownCount} Markdown`,
			`- ${this.options.otherCount} other (attachments, canvas, etc.)`,
		];
		if (this.options.skippedPointerFiles > 0) {
			countLines.push(
				`- ${this.options.skippedPointerFiles} pointer-folder file(s) skipped`,
			);
		}
		contentEl.createEl("p", { text: countLines.join("\n") });
		if (this.options.externalLinkedMarkdownCount > 0) {
			contentEl.createEl("p", {
				text: `Notes linked from outside: ${this.options.externalLinkedMarkdownCount} (pointer notes will be created in \`${normalizePointerFolder(this.options.pointerFolder)}/\`)`,
			});
		}
		if (this.options.externalEmbeddedNonMarkdownCount > 0) {
			contentEl.createEl("p", {
				text: `Non-Markdown files embedded from outside: ${this.options.externalEmbeddedNonMarkdownCount} (these embeds will break)`,
			});
		}

		contentEl.createEl("h3", { text: "Destination" });
		contentEl.createEl("p", {
			text: [
				`Archive root: ${this.options.archiveRootPath}`,
				`Files destination: ${resolveVaultArchiveRoot(this.options.archiveRootPath, this.options.vaultName, this.options.archiveFolderSuffix)}/`,
				this.options.keepFolderStructure
					? `Path pattern: .../${this.options.vaultName}${this.options.archiveFolderSuffix}/<vault-relative-path> (all file types)`
					: `Path pattern: .../${this.options.vaultName}${this.options.archiveFolderSuffix}/<filename> (all file types)`,
			].join("\n"),
		});
		contentEl.createEl("p", {
			cls: "mod-muted",
			text: "All files in scope are archived. Linked Markdown notes are renamed to pointer paths so Obsidian rewrites their links; their verified archive copies are the recovery source. Other originals move to trash (follows your Obsidian trash preference). There is no undo log — keep your own copy if the files matter.",
		});
		const details = contentEl.createEl("details");
		details.createEl("summary", { text: "Advanced: batch ID" });
		details.createEl("p", { text: this.options.batchId, cls: "mod-muted" });
		const buttonRow = contentEl.createDiv({ cls: "modal-button-container" });
		buttonRow
			.createEl("button", { text: "Cancel", cls: "mod-warning" })
			.addEventListener("click", () => this.close());
		buttonRow
			.createEl("button", { text: "Archive selection", cls: "mod-cta" })
			.addEventListener("click", () => {
				this.close();
				this.options.onConfirm();
			});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
