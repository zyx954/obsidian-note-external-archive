const { existsSync, readdirSync, statSync } = require("node:fs");
const { mkdir, readFile, rename, rmdir, unlink, writeFile } = require("node:fs/promises");
const { join } = require("node:path");

function asArrayBuffer(buffer) {
	return buffer.buffer.slice(
		buffer.byteOffset,
		buffer.byteOffset + buffer.byteLength,
	);
}

function updateFilePath(file, newPath) {
	file.path = newPath;
	file.name = newPath.split("/").at(-1);
	file.extension = file.name.includes(".") ? file.name.split(".").at(-1) : "";
	file.basename = file.extension
		? file.name.slice(0, -(file.extension.length + 1))
		: file.name;
}

class TAbstractFile {
	constructor(path) {
		this.path = path;
		this.name = path.split("/").at(-1);
	}
}

class TFile extends TAbstractFile {
	constructor(path) {
		super(path);
		this.extension = this.name.includes(".") ? this.name.split(".").at(-1) : "";
		this.basename = this.extension
			? this.name.slice(0, -(this.extension.length + 1))
			: this.name;
	}
}

class TFolder extends TAbstractFile {
	constructor(path, children = []) {
		super(path);
		this.children = children;
	}
}

function listFiles(vaultRoot, relative = "") {
	const directory = join(vaultRoot, relative);
	if (!existsSync(directory)) return [];
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = relative ? `${relative}/${entry.name}` : entry.name;
		return entry.isDirectory() ? listFiles(vaultRoot, path) : [new TFile(path)];
	});
}

function folderFor(vaultRoot, path) {
	const directory = join(vaultRoot, path);
	if (!existsSync(directory) || !statSync(directory).isDirectory()) return null;
	const children = readdirSync(directory, { withFileTypes: true }).map((entry) => {
		const childPath = path ? `${path}/${entry.name}` : entry.name;
		return entry.isDirectory() ? folderFor(vaultRoot, childPath) : new TFile(childPath);
	});
	return new TFolder(path, children);
}

async function createStubApp(options) {
	const {
		vaultRoot,
		vaultName = "TestVault",
		resolvedLinks = {},
		renameFailure,
		modifyFailure,
	} = options;
	const trashed = [];
	const createdFolders = [];

	const app = {
		metadataCache: { resolvedLinks },
		vault: {
			getName: () => vaultName,
			getFiles: () => listFiles(vaultRoot),
			getMarkdownFiles: () => listFiles(vaultRoot).filter((file) => file.extension === "md"),
			getFolderByPath: (path) => folderFor(vaultRoot, path),
			readBinary: async (file) =>
				asArrayBuffer(await readFile(join(vaultRoot, file.path))),
			getAbstractFileByPath: (path) =>
				folderFor(vaultRoot, path) ??
				(existsSync(join(vaultRoot, path)) ? new TFile(path) : null),
			createFolder: async (path) => {
				await mkdir(join(vaultRoot, path));
				createdFolders.push(path);
				return { path, children: [] };
			},
			modify: async (file, data) => {
				if (modifyFailure) {
					throw modifyFailure;
				}
				await writeFile(join(vaultRoot, file.path), data, "utf8");
			},
			delete: async (file) => {
				await rmdir(join(vaultRoot, file.path));
			},
		},
		fileManager: {
			trashFile: async (file) => {
				trashed.push(file.path);
				await unlink(join(vaultRoot, file.path));
			},
			renameFile: async (file, newPath) => {
				if (renameFailure) {
					throw renameFailure;
				}
				const oldPath = file.path;
				await rename(join(vaultRoot, oldPath), join(vaultRoot, newPath));
				for (const targets of Object.values(resolvedLinks)) {
					if (targets[oldPath] !== undefined) {
						targets[newPath] = (targets[newPath] ?? 0) + targets[oldPath];
						delete targets[oldPath];
					}
				}
				if (resolvedLinks[oldPath]) {
					resolvedLinks[newPath] = resolvedLinks[oldPath];
					delete resolvedLinks[oldPath];
				}
				updateFilePath(file, newPath);
			},
		},
	};

	return { app, trashed, createdFolders, resolvedLinks };
}

class Notice {
	constructor(message) {
		this.message = message;
	}
}

class Modal {
	constructor() {
		const element = () => ({ createEl: element, createDiv: element, empty() {}, addEventListener() {} });
		this.titleEl = { setText() {} };
		this.contentEl = element();
	}
	open() { this.onOpen?.(); return this; }
	close() { this.onClose?.(); }
}

class Plugin {}

class PluginSettingTab {
	constructor() {}
}

class Setting {
	constructor() {}
}

module.exports = {
	Notice,
	Modal,
	Plugin,
	PluginSettingTab,
	Setting,
	createStubApp,
	TAbstractFile,
	TFile,
	TFolder,
	shell: { openPath: async () => "" },
};
