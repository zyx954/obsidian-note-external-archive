import { App, Notice, Plugin, PluginSettingTab, Setting } from "obsidian";
import type { NoteExternalArchiveSettings } from "./types";
import {
	DEFAULT_POINTER_FOLDER,
	DEFAULT_POINTER_PREFIX,
	isValidPointerPrefix,
	normalizePointerFolder,
} from "./pointer-note";

export const DEFAULT_SETTINGS: NoteExternalArchiveSettings = {
	archiveRootPath: "",
	archiveFolderSuffix: "_Archive",
	keepFolderStructure: true,
	archiveFolderRecursive: true,
	createPointerNotes: true,
	pointerFolder: DEFAULT_POINTER_FOLDER,
	pointerPrefix: DEFAULT_POINTER_PREFIX,
};

const INVALID_ARCHIVE_FOLDER_SUFFIX = /[\\/:*?"<>|]/;

export function isValidArchiveFolderSuffix(value: string): boolean {
	const trimmed = value.trim();
	return (
		!INVALID_ARCHIVE_FOLDER_SUFFIX.test(trimmed) &&
		trimmed !== "." &&
		trimmed !== ".."
	);
}

export class NoteExternalArchiveSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: Plugin & {
			settings: NoteExternalArchiveSettings;
			saveSettings: () => Promise<void>;
		},
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Archive root path")
			.setDesc(
				"Absolute path to the external archive folder. Created automatically if missing.",
			)
			.addText((text) =>
				text
					.setPlaceholder("/path/to/external/archive")
					.setValue(this.plugin.settings.archiveRootPath)
					.onChange(async (value) => {
						this.plugin.settings.archiveRootPath = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Archive folder suffix")
			.setDesc(
				"Appended to the vault name for the archive folder, so the archive can be opened as a separate vault without a duplicate name.",
			)
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_SETTINGS.archiveFolderSuffix)
					.setValue(this.plugin.settings.archiveFolderSuffix)
					.onChange(async (value) => {
						const suffix = value.trim();
						if (!isValidArchiveFolderSuffix(value)) {
							new Notice(
								'Archive folder suffix cannot contain / \\ : * ? " < > |, or be . or ..',
							);
							text.setValue(this.plugin.settings.archiveFolderSuffix);
							return;
						}
						this.plugin.settings.archiveFolderSuffix = suffix;
						await this.plugin.saveSettings();
						if (suffix === "") {
							new Notice(
								"Archive folder suffix is empty: the archive vault name will equal the source vault name.",
							);
						}
					}),
			);

		new Setting(containerEl)
			.setName("Keep folder structure")
			.setDesc(
				"When enabled, files retain their vault-relative paths in the archive folder. When disabled, only filenames are kept.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.keepFolderStructure)
					.onChange(async (value) => {
						this.plugin.settings.keepFolderStructure = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Create pointer notes for linked notes")
			.setDesc(
				"Keep external links working by renaming linked Markdown notes to pointer notes after archiving.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.createPointerNotes)
					.onChange(async (value) => {
						this.plugin.settings.createPointerNotes = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Pointer folder")
			.setDesc("Vault-relative folder for pointer notes.")
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_POINTER_FOLDER)
					.setValue(this.plugin.settings.pointerFolder)
					.onChange(async (value) => {
						this.plugin.settings.pointerFolder =
							normalizePointerFolder(value);
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Pointer filename prefix")
			.setDesc("Prefix added to the archived note's pointer filename.")
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_POINTER_PREFIX)
					.setValue(this.plugin.settings.pointerPrefix)
					.onChange(async (value) => {
						if (!isValidPointerPrefix(value)) {
							new Notice(
								'Pointer filename prefix cannot contain # ^ [ ] | \\ / : * ? " < >.',
							);
							text.setValue(this.plugin.settings.pointerPrefix);
							return;
						}
						this.plugin.settings.pointerPrefix = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Archive folder recursively")
			.setDesc(
				"When enabled, Archive folder includes files in subfolders.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.archiveFolderRecursive)
					.onChange(async (value) => {
						this.plugin.settings.archiveFolderRecursive = value;
						await this.plugin.saveSettings();
					}),
			);
	}
}
