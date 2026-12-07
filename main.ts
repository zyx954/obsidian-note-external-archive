import { Plugin, TFile, TFolder } from "obsidian";
import {
	archiveCurrentNote,
	openArchiveRoot,
} from "./src/archive-service";
import {
	archiveCurrentFolder,
	archiveFolderAtPath,
	archiveFolderByPath,
	archiveSelection,
} from "./src/batch-archive";
import {
	DEFAULT_SETTINGS,
	NoteExternalArchiveSettingTab,
} from "./src/settings";
import type { NoteExternalArchiveSettings } from "./src/types";

export default class NoteExternalArchivePlugin extends Plugin {
	config: NoteExternalArchiveSettings = { ...DEFAULT_SETTINGS };

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addSettingTab(new NoteExternalArchiveSettingTab(this.app, this));

		this.addCommand({
			id: "archive-current-note",
			name: "Archive current note",
			callback: () => {
				void archiveCurrentNote(this.app, this.config);
			},
		});

		this.addCommand({
			id: "archive-current-folder",
			name: "Archive selected folder",
			callback: () => {
				void archiveCurrentFolder(this.app, this.config);
			},
		});

		this.addCommand({
			id: "archive-folder-by-path",
			name: "Archive folder by path",
			callback: () => {
				void archiveFolderByPath(this.app, this.config);
			},
		});

		this.addCommand({
			id: "open-archive-root",
			name: "Open archive root",
			callback: () => {
				void openArchiveRoot(this.config);
			},
		});

		this.registerFileExplorerArchiveMenu();
	}

	private registerFileExplorerArchiveMenu(): void {
		this.registerEvent(
			this.app.workspace.on("files-menu", (menu, files) => {
				if (files.length === 0) {
					return;
				}
				menu.addItem((item) => {
					item
						.setTitle(`Archive ${files.length} items (external)`)
						.setIcon("archive")
						.onClick(() => {
							void archiveSelection(
								this.app,
								this.config,
								files.map((file) => file.path),
								"files-menu",
							);
						});
				});
			}),
		);
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (file instanceof TFolder) {
					menu.addItem((item) => {
						item
							.setTitle("Archive folder (external)")
							.setIcon("archive")
							.onClick(() => {
								void archiveFolderAtPath(this.app, this.config, file.path, "context-menu");
							});
					});
				} else if (file instanceof TFile) {
					menu.addItem((item) => {
						item
							.setTitle("Archive file (external)")
							.setIcon("archive")
							.onClick(() => {
								void archiveSelection(this.app, this.config, [file.path], "file-menu");
							});
					});
				}
			}),
		);
	}

	async loadSettings(): Promise<void> {
		this.config = Object.assign(
			{},
			DEFAULT_SETTINGS,
			(await this.loadData()) as Partial<NoteExternalArchiveSettings> | null,
		);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.config);
	}
}
