#!/usr/bin/env node
// The worklet processor comes from vendor/spessasynth_lib (patched), the main-thread half from npm spessasynth_lib.
// They talk over a private message protocol, so the versions must match.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const version = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8")).version;
const vendored = version("vendor/spessasynth_lib/package.json");
const npm = version("node_modules/spessasynth_lib/package.json");
if (vendored !== npm) {
  console.error(
    `✗ spessasynth_lib version mismatch: vendor/ has ${vendored}, node_modules has ${npm}.\n` +
      `  Update both together: npm install spessasynth_lib@<v> --save-exact && npm run vendor:spessasynth`,
  );
  process.exit(1);
}
