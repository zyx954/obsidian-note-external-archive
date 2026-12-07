#!/usr/bin/env node
/**
 * Temp-dir-only checks for per-vault mirror paths and conflict handling.
 * Run from plugin root after `npm run build`.
 */
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	copyFile,
	mkdir,
	mkdtemp,
	readFile,
	readdir,
	rename,
	rm,
	unlink,
	writeFile,
} from "node:fs/promises";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const tempRoot = await mkdtemp(join(tmpdir(), "nea-archive-conflicts-"));
const bundlePath = join(tempRoot, "archive-conflicts-bundle.cjs");
const require = createRequire(import.meta.url);

function asArrayBuffer(buffer) {
	return buffer.buffer.slice(
		buffer.byteOffset,
		buffer.byteOffset + buffer.byteLength,
	);
}

function settings(archiveRootPath, keepFolderStructure) {
	return {
		archiveRootPath,
		archiveFolderSuffix: "_Archive",
		keepFolderStructure,
		archiveFolderRecursive: true,
	};
}

function fileFor(path) {
	const name = path.split("/").at(-1);
	const extension = name.includes(".") ? name.split(".").at(-1) : "";
	return { path, name, extension };
}

async function makeApp(vaultRoot, vaultName, trashed) {
	return {
		vault: {
			getName: () => vaultName,
			readBinary: async (file) =>
				asArrayBuffer(await readFile(join(vaultRoot, file.path))),
		},
		fileManager: {
			trashFile: async (file) => {
				trashed.push(file.path);
				await unlink(join(vaultRoot, file.path));
			},
		},
	};
}

const realIo = { readFile, writeFile, rename, copyFile, unlink };

try {
	await esbuild.build({
		stdin: {
			contents: [
				'export { resolveArchiveDestinationPath } from "./src/utils";',
				'export { archiveOneVaultFile } from "./src/single-archive";',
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
		resolveArchiveDestinationPath,
	} = require(bundlePath);
	const archiveRoot = join(tempRoot, "archive");
	const vaultRoot = join(tempRoot, "vault");
	const vaultName = "MyVault";
	const archiveVaultRoot = join(archiveRoot, `${vaultName}_Archive`);
	await mkdir(archiveRoot, { recursive: true });
	await mkdir(vaultRoot, { recursive: true });

	console.log("archive-conflicts: per-vault destination paths...");
	assert.equal(
		resolveArchiveDestinationPath(
			archiveRoot,
			vaultName,
			"_Archive",
			"Projects/alpha/note.md",
			true,
		),
		join(archiveVaultRoot, "Projects/alpha/note.md"),
	);
	assert.equal(
		resolveArchiveDestinationPath(
			archiveRoot,
			vaultName,
			"_Archive",
			"Projects/alpha/note.md",
			false,
		),
		join(archiveVaultRoot, "note.md"),
	);

	console.log("archive-conflicts: identical destination deduplicates without write...");
	{
		const originalPath = "Dedup/identical.bin";
		const sourcePath = join(vaultRoot, originalPath);
		const destination = join(archiveVaultRoot, originalPath);
		const content = Buffer.from([0, 1, 2, 255, 10]);
		await mkdir(dirname(sourcePath), { recursive: true });
		await mkdir(dirname(destination), { recursive: true });
		await writeFile(sourcePath, content);
		await writeFile(destination, content);
		const trashed = [];
		const app = await makeApp(vaultRoot, vaultName, trashed);
		let writes = 0;
		const io = {
			...realIo,
			writeFile: async (...args) => {
				writes += 1;
				return writeFile(...args);
			},
		};
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot, true),
			fileFor(originalPath),
			{},
			io,
		);
		assert.equal(result.success, true);
		assert.equal(result.status, "deduplicated");
		assert.equal(writes, 0);
		assert.deepEqual(trashed, [originalPath]);
		await assert.rejects(readFile(sourcePath));
		assert.deepEqual(await readFile(destination), content);
	}

	console.log("archive-conflicts: differing destination is versioned...");
	{
		const originalPath = "Versioned/note.md";
		const sourcePath = join(vaultRoot, originalPath);
		const destination = join(archiveVaultRoot, originalPath);
		await mkdir(dirname(sourcePath), { recursive: true });
		await mkdir(dirname(destination), { recursive: true });
		await writeFile(sourcePath, "new content");
		await writeFile(destination, "old content");
		const trashed = [];
		const app = await makeApp(vaultRoot, vaultName, trashed);
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot, true),
			fileFor(originalPath),
		);
		assert.equal(result.success, true);
		assert.equal(result.status, "versioned");
		assert.deepEqual(trashed, [originalPath]);
		assert.equal((await readFile(destination, "utf8")), "new content");
		const versionDir = join(archiveVaultRoot, "_versions/Versioned");
		const versions = await readdir(versionDir);
		assert.equal(versions.length, 1);
		assert.match(versions[0], /^note__v_\d{8}_\d{6}\.md$/);
		assert.equal(
			await readFile(join(versionDir, versions[0]), "utf8"),
			"old content",
		);
	}

	console.log("archive-conflicts: write failure restores old destination...");
	{
		const originalPath = "Rollback/note.md";
		const sourcePath = join(vaultRoot, originalPath);
		const destination = join(archiveVaultRoot, originalPath);
		await mkdir(dirname(sourcePath), { recursive: true });
		await mkdir(dirname(destination), { recursive: true });
		await writeFile(sourcePath, "new but must remain");
		await writeFile(destination, "old must be restored");
		const trashed = [];
		const app = await makeApp(vaultRoot, vaultName, trashed);
		const io = {
			...realIo,
			writeFile: async (path, content) => {
				if (path === destination) {
					throw new Error("simulated destination write failure");
				}
				await writeFile(path, content);
			},
		};
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot, true),
			fileFor(originalPath),
			{},
			io,
		);
		assert.equal(result.success, false);
		assert.match(result.error, /simulated destination write failure/);
		assert.match(result.error, /previous archived version restored/);
		assert.deepEqual(trashed, []);
		assert.equal(await readFile(sourcePath, "utf8"), "new but must remain");
		assert.equal(await readFile(destination, "utf8"), "old must be restored");
	}

	console.log("archive-conflicts: version move failure preserves source and destination...");
	{
		const originalPath = "MoveFailure/note.md";
		const sourcePath = join(vaultRoot, originalPath);
		const destination = join(archiveVaultRoot, originalPath);
		await mkdir(dirname(sourcePath), { recursive: true });
		await mkdir(dirname(destination), { recursive: true });
		await writeFile(sourcePath, "new remains in vault");
		await writeFile(destination, "old remains archived");
		const trashed = [];
		const app = await makeApp(vaultRoot, vaultName, trashed);
		const io = {
			...realIo,
			rename: async () => {
				const error = new Error("simulated rename failure");
				error.code = "EACCES";
				throw error;
			},
		};
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot, true),
			fileFor(originalPath),
			{},
			io,
		);
		assert.equal(result.success, false);
		assert.match(result.error, /simulated rename failure/);
		assert.deepEqual(trashed, []);
		assert.equal(await readFile(sourcePath, "utf8"), "new remains in vault");
		assert.equal(await readFile(destination, "utf8"), "old remains archived");
	}

	console.log("archive-conflicts: same-second version names are collision-safe...");
	{
		const originalPath = "Collision/note.md";
		const sourcePath = join(vaultRoot, originalPath);
		const destination = join(archiveVaultRoot, originalPath);
		const fixedNow = new Date(2026, 8, 27, 14, 5, 6);
		await mkdir(dirname(sourcePath), { recursive: true });
		await mkdir(dirname(destination), { recursive: true });
		await writeFile(destination, "version zero");
		const trashed = [];
		const app = await makeApp(vaultRoot, vaultName, trashed);
		await writeFile(sourcePath, "version one");
		const first = await archiveOneVaultFile(
			app,
			settings(archiveRoot, true),
			fileFor(originalPath),
			{ now: fixedNow },
		);
		await writeFile(sourcePath, "version two");
		const second = await archiveOneVaultFile(
			app,
			settings(archiveRoot, true),
			fileFor(originalPath),
			{ now: fixedNow },
		);
		assert.equal(first.status, "versioned");
		assert.equal(second.status, "versioned");
		const versionDir = join(archiveVaultRoot, "_versions/Collision");
		const versions = (await readdir(versionDir)).sort();
		assert.deepEqual(versions, [
			"note__v_20260927_140506-2.md",
			"note__v_20260927_140506.md",
		]);
		assert.equal(await readFile(destination, "utf8"), "version two");
	}

	console.log("archive-conflicts: concurrent flat-name conflicts serialize safely...");
	{
		const firstOriginalPath = "FlatA/same.md";
		const secondOriginalPath = "FlatB/same.md";
		const firstSourcePath = join(vaultRoot, firstOriginalPath);
		const secondSourcePath = join(vaultRoot, secondOriginalPath);
		const destination = join(archiveVaultRoot, "same.md");
		const fixedNow = new Date(2026, 8, 27, 15, 6, 7);
		await mkdir(dirname(firstSourcePath), { recursive: true });
		await mkdir(dirname(secondSourcePath), { recursive: true });
		await mkdir(dirname(destination), { recursive: true });
		await writeFile(firstSourcePath, "flat source one");
		await writeFile(secondSourcePath, "flat source two");
		await writeFile(destination, "flat original archive");
		const trashed = [];
		const app = await makeApp(vaultRoot, vaultName, trashed);
		const [first, second] = await Promise.all([
			archiveOneVaultFile(
				app,
				settings(archiveRoot, false),
				fileFor(firstOriginalPath),
				{ now: fixedNow },
			),
			archiveOneVaultFile(
				app,
				settings(archiveRoot, false),
				fileFor(secondOriginalPath),
				{ now: fixedNow },
			),
		]);
		assert.equal(first.status, "versioned");
		assert.equal(second.status, "versioned");
		assert.deepEqual(trashed.sort(), [firstOriginalPath, secondOriginalPath]);
		const versionDir = join(archiveVaultRoot, "_versions");
		const versions = (await readdir(versionDir))
			.filter((name) => name.startsWith("same__v_20260927_150607"))
			.sort();
		assert.deepEqual(versions, [
			"same__v_20260927_150607-2.md",
			"same__v_20260927_150607.md",
		]);
		const preservedContents = await Promise.all([
			readFile(destination, "utf8"),
			...versions.map((name) => readFile(join(versionDir, name), "utf8")),
		]);
		assert.deepEqual(preservedContents.sort(), [
			"flat original archive",
			"flat source one",
			"flat source two",
		]);
	}

	console.log("archive-conflicts: EXDEV falls back to copy, verify, unlink...");
	{
		const originalPath = "CrossDevice/note.md";
		const sourcePath = join(vaultRoot, originalPath);
		const destination = join(archiveVaultRoot, originalPath);
		await mkdir(dirname(sourcePath), { recursive: true });
		await mkdir(dirname(destination), { recursive: true });
		await writeFile(sourcePath, "new cross-device content");
		await writeFile(destination, "old cross-device content");
		const trashed = [];
		const app = await makeApp(vaultRoot, vaultName, trashed);
		const exdevIo = {
			...realIo,
			rename: async () => {
				const error = new Error("simulated EXDEV");
				error.code = "EXDEV";
				throw error;
			},
		};
		const result = await archiveOneVaultFile(
			app,
			settings(archiveRoot, true),
			fileFor(originalPath),
			{},
			exdevIo,
		);
		assert.equal(result.success, true);
		assert.equal(result.status, "versioned");
		assert.deepEqual(trashed, [originalPath]);
		assert.equal(
			await readFile(destination, "utf8"),
			"new cross-device content",
		);
	}

	console.log("archive-conflicts: all checks passed");
} finally {
	await rm(tempRoot, { recursive: true, force: true });
}
