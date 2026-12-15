// Zips dist/ into release/lookbusy-<version>.zip and writes its SHA-256 next to it.
// Run `npm run package`, which cleans and builds first.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const { version } = JSON.parse(await readFile('manifest.json', 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`manifest.json version "${version}" is not x.y.z`);

const outDir = resolve('release');
const zipPath = resolve(outDir, `lookbusy-${version}.zip`);
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

// -X drops extra file attributes so the zip only depends on file contents.
execFileSync('zip', ['-r', '-X', '-q', zipPath, '.'], { cwd: resolve('dist'), stdio: 'inherit' });

const hash = createHash('sha256').update(await readFile(zipPath)).digest('hex');
await writeFile(`${zipPath}.sha256`, `${hash}  lookbusy-${version}.zip\n`);
console.log(`Packaged ${zipPath}\nSHA-256 ${hash}`);
