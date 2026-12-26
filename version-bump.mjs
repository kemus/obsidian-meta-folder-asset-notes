import { randomUUID } from "node:crypto";
import {
	closeSync, fchmodSync, lstatSync, openSync, readFileSync,
	renameSync, unlinkSync, writeFileSync,
} from "node:fs";

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-z-][\da-z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-z-][\da-z-]*))*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i;

function assertVersion(value, field) {
	if (typeof value !== "string" || value.trim() !== value || !VERSION.test(value)) {
		throw new Error(`${field} must be a semantic version`);
	}
}

function readObject(path) {
	const info = lstatSync(path);
	if (!info.isFile()) throw new Error(`${path} must be a regular file`);
	const original = readFileSync(path);
	let data;
	try {
		data = JSON.parse(original.toString("utf8"));
	} catch (cause) {
		throw new Error(`Invalid JSON in ${path}`, { cause });
	}
	if (data === null || typeof data !== "object" || Array.isArray(data)) {
		throw new Error(`${path} must contain a JSON object`);
	}
	return { path, original, data, mode: info.mode & 0o777 };
}

const targetVersion = process.env.npm_package_version;
assertVersion(targetVersion, "npm_package_version");

const manifest = readObject("manifest.json");
const versions = readObject("versions.json");
const { minAppVersion } = manifest.data;
assertVersion(minAppVersion, "manifest.json minAppVersion");
for (const [version, minimum] of Object.entries(versions.data)) {
	assertVersion(version, "versions.json release key");
	assertVersion(minimum, `versions.json minimum for ${version}`);
}

manifest.data.version = targetVersion;
versions.data[targetVersion] = minAppVersion;
const [newManifest, newVersions] = [manifest, versions].map(({ data }) =>
	Buffer.from(JSON.stringify(data, null, "\t"))
);

// Publish each complete file with one rename. The pair still needs rollback
// if the second replacement fails, and assumes no concurrent writers.
function replace({ path, mode }, contents) {
	const temp = `.${path}.${randomUUID()}.tmp`;
	const file = openSync(temp, "wx", 0o600);
	try {
		try {
			writeFileSync(file, contents);
			fchmodSync(file, mode);
		} finally {
			closeSync(file);
		}
		if (!readFileSync(temp).equals(contents)) throw new Error(`Incomplete write for ${path}`);
		renameSync(temp, path);
	} catch (error) {
		try {
			unlinkSync(temp);
		} catch (cleanup) {
			throw new AggregateError([error, cleanup], `Failed to clean up ${temp}`);
		}
		throw error;
	}
}

replace(manifest, newManifest);
try {
	replace(versions, newVersions);
} catch (error) {
	try {
		replace(manifest, manifest.original);
	} catch (rollback) {
		throw new AggregateError([error, rollback], "Version update and metadata rollback failed");
	}
	throw error;
}
