// The package's own package.json, read once: the one place that needs the file, so that the build of the vendored
// check (tools/build.mjs) can replace this module with the inlined values and the bundle reads no file of the package.
// Runtime imports: node:* only.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));

/** `name` is the npm package (scoped); `cli` is the command and the plugin's name, `agent-setup`. */
export const PACKAGE = { ...pkg, cli: Object.keys(pkg.bin)[0] };
