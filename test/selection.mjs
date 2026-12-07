#!/usr/bin/env node
/** temp-dir-only checks for Explorer multi-selection archiving. */
import { strict as assert } from "node:assert";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const tempRoot = await mkdtemp(join(tmpdir(), "nea-selection-"));
const bundlePath = join(tempRoot, "selection-bundle.cjs");
const require = createRequire(import.meta.url);
const { createStubApp } = require("./stubs/obsidian.cjs");

function settings(archiveRootPath) {
	return {
		archiveRootPath,
		archiveFolderSuffix: "_Archive",
		keepFolderStructure: true,
		archiveFolderRecursive: true,
		createPointerNotes: true,
		pointerFolder: "_migrated",
		pointerPrefix: "📦",
	};
}

async function writeVaultFile(vaultRoot, path, content = path) {
	await mkdir(dirname(join(vaultRoot, path)), { recursive: true });
	await writeFile(join(vaultRoot, path), content);
}

async function waitFor(predicate, label) {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		if (predicate()) return;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error(`Timed out waiting for ${label}`);
}

try {
	await esbuild.build({
		stdin: {
			contents: [
				'export { archiveSelection, expandSelection } from "./src/batch-archive";',
				'export { SelectionBatchPreviewModal } from "./src/batch-preview-modal";',
			].join("\n"),
			resolveDir: pluginRoot,
			loader: "ts",
		},
		bundle: true,
		platform: "node",
		format: "cjs",
		target: "node18",
		outfile: bundlePath,
		plugins: [{
			name: "runtime-stubs",
			setup(build) {
				for (const filter of [/^obsidian$/, /^electron$/]) {
					build.onResolve({ filter }, () => ({ path: join(pluginRoot, "test/stubs/obsidian.cjs") }));
				}
			},
		}],
		logLevel: "silent",
	});

	const { archiveSelection, expandSelection, SelectionBatchPreviewModal } = require(bundlePath);
	const observedBatchIds = [];
	SelectionBatchPreviewModal.prototype.open = function openAndConfirm() {
		observedBatchIds.push(this.options.batchId);
		this.options.onConfirm();
		return this;
	};

	console.log("selection: expands a folder and two files into one archive selection...");
	{
		const vaultRoot = join(tempRoot, "vault-one");
		const archiveRoot = join(tempRoot, "archive-one");
		await mkdir(vaultRoot, { recursive: true });
		await writeVaultFile(vaultRoot, "A.md", "[[B]]");
		await writeVaultFile(vaultRoot, "B.md");
		await writeVaultFile(vaultRoot, "Folder/D.txt");
		await writeVaultFile(vaultRoot, "C.md", "[[A]]");
		const { app } = await createStubApp({
			vaultRoot,
			resolvedLinks: { "A.md": { "B.md": 1 }, "C.md": { "A.md": 1 } },
		});
		await archiveSelection(app, settings(archiveRoot), ["A.md", "B.md", "Folder"], "files-menu");
		await waitFor(() => existsSync(join(archiveRoot, "TestVault_Archive", "Folder/D.txt")), "selection archive");
		for (const path of ["A.md", "B.md", "Folder/D.txt"]) {
			assert.ok(existsSync(join(archiveRoot, "TestVault_Archive", path)), path);
		}
		assert.ok(existsSync(join(vaultRoot, "_migrated/📦A.md")), "external referrer creates A pointer");
		assert.equal(existsSync(join(vaultRoot, "_migrated/📦B.md")), false, "internal A link does not create B pointer");
		assert.equal(observedBatchIds.length, 1, "one preview/batch invocation");
		assert.equal(new Set(observedBatchIds).size, 1, "one batch id");
	}

	console.log("selection: deduplicates a selected folder and its selected child file...");
	{
		const vaultRoot = join(tempRoot, "vault-dedup");
		const archiveRoot = join(tempRoot, "archive-dedup");
		await mkdir(vaultRoot, { recursive: true });
		await writeVaultFile(vaultRoot, "Folder/once.md");
		const { app } = await createStubApp({ vaultRoot });
		const expansion = expandSelection(app, settings(archiveRoot), ["Folder", "Folder/once.md"]);
		assert.deepEqual(expansion.files.map((file) => file.path), ["Folder/once.md"]);
		await archiveSelection(app, settings(archiveRoot), ["Folder", "Folder/once.md"], "files-menu");
		await waitFor(() => existsSync(join(archiveRoot, "TestVault_Archive/Folder/once.md")), "deduplicated selection archive");
		assert.equal(existsSync(join(vaultRoot, "Folder/once.md")), false);
	}

	console.log("selection: blocks vault-root selection without moving files...");
	{
		const vaultRoot = join(tempRoot, "vault-root");
		const archiveRoot = join(tempRoot, "archive-root");
		await mkdir(vaultRoot, { recursive: true });
		await writeVaultFile(vaultRoot, "stay.md");
		const { app } = await createStubApp({ vaultRoot });
		const expansion = expandSelection(app, settings(archiveRoot), ["/", "stay.md"]);
		assert.equal(expansion.blockedVaultRoot, true);
		await archiveSelection(app, settings(archiveRoot), ["/", "stay.md"], "files-menu");
		assert.ok(existsSync(join(vaultRoot, "stay.md")));
		assert.equal(existsSync(archiveRoot), false);
	}

	console.log("selection: skips pointer-folder files and records the skip count...");
	{
		const vaultRoot = join(tempRoot, "vault-pointer");
		const archiveRoot = join(tempRoot, "archive-pointer");
		await mkdir(vaultRoot, { recursive: true });
		await writeVaultFile(vaultRoot, "Normal.md");
		await writeVaultFile(vaultRoot, "_migrated/old.md");
		const { app } = await createStubApp({ vaultRoot });
		const expansion = expandSelection(app, settings(archiveRoot), ["Normal.md", "_migrated", "_migrated/old.md"]);
		assert.deepEqual(expansion.files.map((file) => file.path), ["Normal.md"]);
		assert.equal(expansion.skippedPointerFiles, 1);
		await archiveSelection(app, settings(archiveRoot), ["Normal.md", "_migrated", "_migrated/old.md"], "files-menu");
		await waitFor(() => existsSync(join(archiveRoot, "TestVault_Archive/Normal.md")), "pointer-filtered selection archive");
		assert.ok(existsSync(join(vaultRoot, "_migrated/old.md")));
	}

	console.log("selection: only selected folder roots are cleaned up...");
	{
		const vaultRoot = join(tempRoot, "vault-cleanup");
		const archiveRoot = join(tempRoot, "archive-cleanup");
		await mkdir(vaultRoot, { recursive: true });
		await writeVaultFile(vaultRoot, "Empty/F.md");
		await writeVaultFile(vaultRoot, "KeepParent/G.md");
		const { app } = await createStubApp({ vaultRoot });
		await archiveSelection(app, settings(archiveRoot), ["Empty", "KeepParent/G.md"], "files-menu");
		await waitFor(() => existsSync(join(archiveRoot, "TestVault_Archive/KeepParent/G.md")), "cleanup selection archive");
		assert.equal(existsSync(join(vaultRoot, "Empty")), false, "selected empty folder removed");
		assert.equal(existsSync(join(vaultRoot, "KeepParent")), true, "individual file parent retained");
	}

	console.log("selection: all checks passed");
} finally {
	await rm(tempRoot, { recursive: true, force: true });
}
