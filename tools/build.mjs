// Builds the vendored check: `dist/agent-setup-check.mjs`, one ESM file with src/check-cli.mjs and every module it
// uses. The bundle imports only `node:*` and reads no file of the package: `src/package.mjs` is replaced by the
// package's name, version and homepage as literals. esbuild is a devDependency used here only.
// Usage: node tools/build.mjs [outfile]   (default dist/agent-setup-check.mjs)
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DIST = join(ROOT, 'dist', 'agent-setup-check.mjs');

/** Bundles src/check-cli.mjs into `outfile`. The same inputs always give the same bytes. */
export async function bundle(outfile = DIST) {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const inlinePackage = {
    name: 'inline-package',
    setup(b) {
      b.onLoad({ filter: /[\\/]src[\\/]package\.mjs$/ }, () => ({
        contents: `export const PACKAGE = ${JSON.stringify({ name: pkg.name, cli: Object.keys(pkg.bin)[0], version: pkg.version, homepage: pkg.homepage })};\n`,
        loader: 'js',
      }));
    },
  };
  await build({
    absWorkingDir: ROOT,
    entryPoints: ['src/check-cli.mjs'],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    charset: 'utf8',
    legalComments: 'none',
    banner: { js: `// agent-setup-check v${pkg.version}. Generated; do not edit. ${pkg.homepage}` },
    plugins: [inlinePackage],
    logLevel: 'warning',
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outfile = process.argv[2] ? resolve(process.argv[2]) : DIST;
  await bundle(outfile);
  console.log(`built ${outfile}`);
}
