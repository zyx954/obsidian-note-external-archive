import { App, Modal, Notice, Setting, TFolder } from "obsidian";
import {
	normalizeVaultFolderInput,
	validateVaultFolderInput,
} from "./folder-selection";

interface ArchiveFolderPathModalOptions {
	initialPath?: string;
	onSubmit: (folderPath: string) => void;
}

export class ArchiveFolderPathModal extends Modal {
	private folderPath: string;

	constructor(
		app: App,
		private readonly options: ArchiveFolderPathModalOptions
	) {
		super(app);
		this.folderPath = options.initialPath ?? "";
		this.titleEl.setText("Archive folder by path");
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl("p", {
			text: "Enter a vault-relative folder path. Subfolder inclusion follows the plugin setting Archive folder recursively.",
		});
		contentEl.createEl("p", {
			cls: "mod-muted",
			text: "Example: Projects/2023/Old drafts",
		});

		new Setting(contentEl)
			.setName("Folder path")
			.setDesc("Must be an existing folder in this vault.")
			.addText((text) => {
				text
					.setPlaceholder("Folder/subfolder")
					.setValue(this.folderPath)
					.onChange((value) => {
						this.folderPath = value;
					});
			});

		const buttonRow = contentEl.createDiv({ cls: "modal-button-container" });
		buttonRow
			.createEl("button", { text: "Cancel", cls: "mod-warning" })
			.addEventListener("click", () => this.close());
		buttonRow
			.createEl("button", { text: "Continue", cls: "mod-cta" })
			.addEventListener("click", () => {
				const validationError = validateVaultFolderInput(this.folderPath);
				if (validationError) {
					new Notice(validationError);
					return;
				}

				const folderPath = normalizeVaultFolderInput(this.folderPath);
				if (folderPath === "") {
					new Notice(
						"Enter a folder path inside the vault. An empty path points to the vault root and is blocked."
					);
					return;
				}

				const abstract = this.app.vault.getAbstractFileByPath(folderPath);
				if (!(abstract instanceof TFolder)) {
					new Notice(`Folder not found: ${folderPath}`);
					return;
				}

				this.close();
				this.options.onSubmit(folderPath);
			});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
