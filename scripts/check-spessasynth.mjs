#!/usr/bin/env node
// The worklet processor is built from vendor/ (patched); the main-thread half comes from npm. The two share a
// private message protocol and serialized data (e.g. BasicMIDI), so the vendored and installed versions must match.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const version = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8")).version;
let ok = true;
for (const pkg of ["spessasynth_lib", "spessasynth_core"]) {
  const vendored = version(`vendor/${pkg}/package.json`);
  const npm = version(`node_modules/${pkg}/package.json`);
  if (vendored !== npm) {
    console.error(`✗ ${pkg} version mismatch: vendor/ has ${vendored}, node_modules has ${npm}.`);
    ok = false;
  }
}
if (!ok) {
  console.error(`  Update them together: npm install <pkg>@<version> --save-exact && npm run vendor:spessasynth (see vendor/README.md)`);
  process.exit(1);
}
