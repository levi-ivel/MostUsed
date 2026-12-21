import { readFileSync, statSync } from "node:fs";
import { version } from "../package.json";
import manifest from "../manifest.json";
import versions from "../versions.json";

const tag = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version) || tag !== version) {
	throw new Error(`Expected a numeric release tag matching package.json (${version}), got ${tag}.`);
}

if (manifest.version !== version) {
	throw new Error(`manifest.json declares ${manifest.version}, expected ${version}.`);
}

const minimumVersions: Record<string, string> = versions;
if (!manifest.minAppVersion || minimumVersions[version] !== manifest.minAppVersion) {
	throw new Error(`versions.json must map ${version} to manifest.minAppVersion (${manifest.minAppVersion}).`);
}

const notes = `docs/releases/${tag}.md`;
if (!readFileSync(notes, "utf8").trim()) {
	throw new Error(`Release notes are empty: ${notes}`);
}

for (const asset of ["main.js", "manifest.json", "styles.css"]) {
	const file = statSync(asset, { throwIfNoEntry: false });
	if (!file?.isFile() || file.size === 0) {
		throw new Error(`Missing or empty release asset: ${asset}`);
	}
}
