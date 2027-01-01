import { readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const source = readFileSync(new URL("../src/version.ts", import.meta.url), "utf8");
if (!source.includes(`"${version}"`)) {
  console.error(`src/version.ts does not say ${version}, the version in package.json.`);
  process.exit(1);
}
