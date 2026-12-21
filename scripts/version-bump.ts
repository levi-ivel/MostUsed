import { writeFileSync } from "node:fs";
import { version } from "../package.json";
import manifest from "../manifest.json";
import versions from "../versions.json";

manifest.version = version;
writeFileSync("manifest.json", JSON.stringify(manifest, null, "\t"));

const updatedVersions = { ...versions, [version]: manifest.minAppVersion };
writeFileSync("versions.json", JSON.stringify(updatedVersions, null, "\t"));
