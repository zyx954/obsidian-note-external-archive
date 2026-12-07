#!/usr/bin/env node
/**
 * Guard: dialog, notice and setting text is plain text, so Markdown backticks show
 * up literally. Only files that write Markdown note content may contain them.
 */
import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
// pointer-note.ts builds the Markdown body of pointer notes, where code spans are intended.
const markdownWriters = new Set(["pointer-note.ts"]);
const files = [
	join(pluginRoot, "main.ts"),
	...readdirSync(join(pluginRoot, "src"))
		.filter((name) => name.endsWith(".ts") && !markdownWriters.has(name))
		.map((name) => join(pluginRoot, "src", name)),
];

const offenders = [];
for (const file of files) {
	readFileSync(file, "utf8")
		.split("\n")
		.forEach((line, index) => {
			const code = line.replace(/^\s*(\/\/|\*|\/\*).*$/, "");
			if (code.includes("\\`") || /"[^"]*`[^"]*"/.test(code) || /'[^']*`[^']*'/.test(code)) {
				offenders.push(`${file.slice(pluginRoot.length + 1)}:${index + 1}: ${line.trim()}`);
			}
		});
}
assert.deepEqual(offenders, [], `Raw backticks in UI text:\n${offenders.join("\n")}`);
console.log(`ui-text: ${files.length} files checked, no raw backticks in UI text`);
