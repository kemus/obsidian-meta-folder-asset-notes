import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./version-bump.mjs", import.meta.url));
const manifest = '{ "version": "1.0.0", "minAppVersion": "0.1.0", "name": "Fixture café" }\r\n';
const versions = '{ "1.0.0": "0.1.0" }\n';

function run(t, {
	targetVersion = "1.0.1",
	before = { "manifest.json": manifest, "versions.json": versions },
	writeFailure,
} = {}) {
	const cwd = mkdtempSync(join(tmpdir(), "version-bump-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	for (const [name, contents] of Object.entries(before)) {
		if (contents !== null) writeFileSync(join(cwd, name), contents);
	}

	const args = [];
	if (writeFailure) {
		const preload = join(cwd, "fail-write.cjs");
		writeFileSync(preload, `
const fs = require("node:fs");
const writeFileSync = fs.writeFileSync;
let writes = 0;
fs.writeFileSync = (file, ...args) => {
	if (++writes === 2 && ${writeFailure !== "rename"}) {
		if (!fs.readFileSync("manifest.json", "utf8").includes("1.0.1")) {
			throw new Error("versions.json write ran before the manifest update");
		}
		if (${writeFailure === "partial"}) writeFileSync(file, "{");
		throw new Error("injected versions.json write failure");
	}
	return writeFileSync(file, ...args);
};
const renameSync = fs.renameSync;
fs.renameSync = (from, to) => {
	if (to === "versions.json") throw new Error("injected versions.json write failure");
	renameSync(from, to);
};
require("node:module").syncBuiltinESMExports();
`);
		args.push("--require", preload);
	}
	const env = { ...process.env };
	delete env.npm_package_version;
	if (targetVersion !== null) env.npm_package_version = targetVersion;
	const result = spawnSync(process.execPath, [...args, script], { cwd, env, encoding: "utf8" });
	if (result.error) throw result.error;

	assert.deepEqual(readdirSync(cwd).filter(name => name.endsWith(".tmp")), []);
	const after = {};
	for (const name of Object.keys(before)) {
		try {
			after[name] = readFileSync(join(cwd, name));
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
			after[name] = null;
		}
	}
	return { result, after };
}

function assertUnchanged({ result, after }, before, diagnostic) {
	for (const [name, contents] of Object.entries(before)) {
		assert.deepEqual(after[name], contents === null ? null : Buffer.from(contents), name);
	}
	assert.equal(result.status, 1, result.stderr);
	assert.match(result.stderr, diagnostic);
}

test("writes both files with existing formatting and preserves unrelated data", (t) => {
	const { result, after } = run(t, { targetVersion: "1.1.0-beta.1" });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(after["manifest.json"].toString(), '{\n\t"version": "1.1.0-beta.1",\n\t"minAppVersion": "0.1.0",\n\t"name": "Fixture café"\n}');
	assert.equal(after["versions.json"].toString(), '{\n\t"1.0.0": "0.1.0",\n\t"1.1.0-beta.1": "0.1.0"\n}');
});

test("updates the compatibility value when the release already exists", (t) => {
	const before = { "manifest.json": manifest.replace("0.1.0", "0.2.0"), "versions.json": versions };
	const { result, after } = run(t, { before, targetVersion: "1.0.0" });
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(JSON.parse(after["versions.json"]), { "1.0.0": "0.2.0" });
});

for (const [label, contents] of [
	["missing", null],
	["invalid JSON", "{"],
	["null", "null"],
	["an array", "[]"],
	["an invalid release key", '{"broken":"0.1.0"}'],
	["an invalid minimum", '{"1.0.0":null}'],
]) {
	test(`leaves both files alone when versions.json is ${label}`, (t) => {
		const before = { "manifest.json": manifest, "versions.json": contents };
		assertUnchanged(run(t, { before }), before, /versions\.json/);
	});
}

test("rejects an invalid manifest", (t) => {
	const before = { "manifest.json": "[]", "versions.json": versions };
	assertUnchanged(run(t, { before }), before, /manifest\.json/);
});

test("rejects a missing minAppVersion", (t) => {
	const before = { "manifest.json": '{"version":"1.0.0"}', "versions.json": versions };
	assertUnchanged(run(t, { before }), before, /minAppVersion/);
});

for (const targetVersion of [null, "broken"]) {
	test(`rejects target version ${JSON.stringify(targetVersion)}`, (t) => {
		const before = { "manifest.json": manifest, "versions.json": versions };
		assertUnchanged(run(t, { before, targetVersion }), before, /npm_package_version/);
	});
}

for (const writeFailure of ["before write", "partial", "rename"]) {
	test(`restores both files after a versions.json write failure (${writeFailure})`, (t) => {
		const before = { "manifest.json": manifest, "versions.json": versions };
		assertUnchanged(run(t, { before, writeFailure }), before, /injected versions\.json write failure/);
	});
}
