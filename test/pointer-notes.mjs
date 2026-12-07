#!/usr/bin/env node
/** pointer-note checks. All filesystem work stays under a temp directory. */
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	copyFile,
	mkdir,
	mkdtemp,
	readFile,
	rename,
	rm,
	unlink,
	writeFile,
} from "node:fs/promises";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

// Pin the time zone so pointer timestamps are deterministic.
process.env.TZ = "UTC";

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const tempRoot = await mkdtemp(join(tmpdir(), "nea-pointer-notes-"));
const bundlePath = join(tempRoot, "pointer-notes-bundle.cjs");
const require = createRequire(import.meta.url);
const { createStubApp } = require("./stubs/obsidian.cjs");

function settings(archiveRootPath, overrides = {}) {
	return {
		archiveRootPath,
		archiveFolderSuffix: "_Archive",
		keepFolderStructure: true,
		archiveFolderRecursive: true,
		createPointerNotes: true,
		pointerFolder: "_migrated",
		pointerPrefix: "📦",
		...overrides,
	};
}

function fileFor(path) {
	const name = path.split("/").at(-1);
	const extension = name.includes(".") ? name.split(".").at(-1) : "";
	return {
		path,
		name,
		extension,
		basename: extension ? name.slice(0, -(extension.length + 1)) : name,
	};
}

async function writeVaultFile(vaultRoot, path, content) {
	await mkdir(dirname(join(vaultRoot, path)), { recursive: true });
	await writeFile(join(vaultRoot, path), content);
}

const realIo = { readFile, writeFile, rename, copyFile, unlink };

try {
	await esbuild.build({
		stdin: {
			contents: [
				'export { archiveOneVaultFile } from "./src/single-archive";',
				'export { createPointerPlan, isValidPointerPrefix } from "./src/pointer-note";',
			].join("\n"),
			resolveDir: pluginRoot,
			loader: "ts",
		},
		bundle: true,
		platform: "node",
		format: "cjs",
		target: "node18",
		outfile: bundlePath,
		plugins: [
			{
				name: "obsidian-stub",
				setup(build) {
					build.onResolve({ filter: /^obsidian$/ }, () => ({
						path: join(pluginRoot, "test/stubs/obsidian.cjs"),
					}));
				},
			},
		],
		logLevel: "silent",
	});

	const {
		archiveOneVaultFile,
		createPointerPlan,
		isValidPointerPrefix,
	} = require(bundlePath);
	const archiveRoot = join(tempRoot, "archive");
	const vaultRoot = join(tempRoot, "vault");
	const vaultName = "MyVault";
	const archiveVaultRoot = join(archiveRoot, `${vaultName}_Archive`);
	await mkdir(archiveRoot, { recursive: true });
	await mkdir(vaultRoot, { recursive: true });

	console.log("pointer-notes: unreferenced note is moved to trash...");
	{
		const path = "NoRefs/note.md";
		await writeVaultFile(vaultRoot, path, "unreferenced");
		const { app, trashed } = await createStubApp({ vaultRoot, vaultName });
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot),
			fileFor(path),
			{},
			realIo,
		);
		assert.equal(result.success, true);
		assert.equal(result.pointerPath, undefined);
		assert.deepEqual(trashed, [path]);
		await assert.rejects(readFile(join(vaultRoot, path)));
	}

	console.log("pointer-notes: external referrer creates exact pointer and rewrites target...");
	{
		const path = "Projects/Foo/Plan.md";
		const pointerPath = "_migrated/Projects/Foo/📦Plan.md";
		const originalContent = "# Plan\n\nArchived body.";
		const fixedNow = new Date("2026-09-27T06:05:09.123Z");
		await writeVaultFile(vaultRoot, path, originalContent);
		const links = { "Referrer.md": { [path]: 1 } };
		const { app, trashed, resolvedLinks } = await createStubApp({
			vaultRoot,
			vaultName,
			resolvedLinks: links,
		});
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot),
			fileFor(path),
			{ now: fixedNow },
			realIo,
		);
		assert.equal(result.success, true);
		assert.equal(result.pointerPath, pointerPath);
		assert.deepEqual(trashed, []);
		assert.equal(resolvedLinks["Referrer.md"][path], undefined);
		assert.equal(resolvedLinks["Referrer.md"][pointerPath], 1);
		assert.equal(
			await readFile(join(archiveVaultRoot, path), "utf8"),
			originalContent,
		);
		const pointer = await readFile(join(vaultRoot, pointerPath), "utf8");
		const archivePath = join(archiveVaultRoot, path);
		assert.deepEqual(pointer.split("\n").slice(0, 7), [
			"---",
			"archived_pointer: true",
			`archived_from: ${JSON.stringify(path)}`,
			`archived_to: ${JSON.stringify(archivePath)}`,
			`archived_vault: ${JSON.stringify(vaultName)}`,
			'archived_at: "2026-09-27T06:05:09.123+00:00"',
			"---",
		]);
		assert.match(pointer, /^# 📦 Plan$/m);
		assert.match(
			pointer,
			new RegExp(`obsidian://open\\?path=${encodeURIComponent(archivePath).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
		);
	}

	console.log("pointer-notes: batch-internal referrer does not create pointer...");
	{
		const targetPath = "Batch/target.md";
		const referrerPath = "Batch/referrer.md";
		await writeVaultFile(vaultRoot, targetPath, "batch target");
		await writeVaultFile(vaultRoot, referrerPath, "[[target]]");
		const { app, trashed } = await createStubApp({
			vaultRoot,
			vaultName,
			resolvedLinks: { [referrerPath]: { [targetPath]: 1 } },
		});
		const archivedPaths = new Set([targetPath, referrerPath]);
		const targetFile = fileFor(targetPath);
		const plan = createPointerPlan(
			app,
			settings(archiveRoot),
			targetFile,
			archivedPaths,
		);
		assert.equal(plan, null);
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot),
			targetFile,
			{ archivedPaths, pointerPlan: plan },
			realIo,
		);
		assert.equal(result.pointerPath, undefined);
		assert.deepEqual(trashed, [targetPath]);
	}

	console.log("pointer-notes: pointer collision uses (2) suffix...");
	{
		const path = "Collision/note.md";
		await writeVaultFile(vaultRoot, path, "collision source");
		await writeVaultFile(vaultRoot, "_migrated/Collision/📦note.md", "occupied");
		const { app } = await createStubApp({
			vaultRoot,
			vaultName,
			resolvedLinks: { "Outside.md": { [path]: 1 } },
		});
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot),
			fileFor(path),
			{},
			realIo,
		);
		assert.equal(result.pointerPath, "_migrated/Collision/📦note (2).md");
		assert.equal(
			await readFile(join(vaultRoot, "_migrated/Collision/📦note.md"), "utf8"),
			"occupied",
		);
	}

	console.log("pointer-notes: rename failure leaves source untouched and reports error...");
	{
		const path = "RenameFail/note.md";
		await writeVaultFile(vaultRoot, path, "must remain");
		const { app, trashed } = await createStubApp({
			vaultRoot,
			vaultName,
			resolvedLinks: { "Outside2.md": { [path]: 1 } },
			renameFailure: new Error("simulated vault rename failure"),
		});
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot),
			fileFor(path),
			{},
			realIo,
		);
		assert.equal(result.success, false);
		assert.match(result.error, /pointer rename failed/);
		assert.deepEqual(trashed, []);
		assert.equal(await readFile(join(vaultRoot, path), "utf8"), "must remain");
		assert.equal(
			await readFile(join(archiveVaultRoot, path), "utf8"),
			"must remain",
		);
	}

	console.log("pointer-notes: disabled pointer setting keeps the trash behavior...");
	{
		const path = "Disabled/note.md";
		await writeVaultFile(vaultRoot, path, "disabled pointer");
		const { app, trashed } = await createStubApp({
			vaultRoot,
			vaultName,
			resolvedLinks: { "Outside3.md": { [path]: 1 } },
		});
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot, { createPointerNotes: false }),
			fileFor(path),
			{},
			realIo,
		);
		assert.equal(result.pointerPath, undefined);
		assert.deepEqual(trashed, [path]);
	}

	console.log("pointer-notes: modify failure keeps renamed original and rewritten link...");
	{
		const path = "ModifyFail/note.md";
		const pointerPath = "_migrated/ModifyFail/📦note.md";
		await writeVaultFile(vaultRoot, path, "original content survives");
		const { app, trashed, resolvedLinks } = await createStubApp({
			vaultRoot,
			vaultName,
			resolvedLinks: { "Outside4.md": { [path]: 1 } },
			modifyFailure: new Error("simulated pointer modify failure"),
		});
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot),
			fileFor(path),
			{},
			realIo,
		);
		assert.equal(result.success, true);
		assert.equal(result.pointerPath, pointerPath);
		assert.match(result.warning, /pointer content update failed/);
		assert.deepEqual(trashed, []);
		assert.equal(
			await readFile(join(vaultRoot, pointerPath), "utf8"),
			"original content survives",
		);
		assert.equal(resolvedLinks["Outside4.md"][pointerPath], 1);
	}

	console.log("pointer-notes: pointer prefix validator rejects forbidden characters...");
	assert.equal(isValidPointerPrefix(""), true);
	assert.equal(isValidPointerPrefix("📦"), true);
	assert.equal(isValidPointerPrefix("archive-"), true);
	for (const invalid of ["bad#", "bad^", "bad[", "bad]", "bad|", "bad\\", "bad/", "bad:", "bad*", "bad?", 'bad"', "bad<", "bad>"]) {
		assert.equal(isValidPointerPrefix(invalid), false, invalid);
	}

	console.log("pointer-notes: all checks passed");
} finally {
	await rm(tempRoot, { recursive: true, force: true });
}
