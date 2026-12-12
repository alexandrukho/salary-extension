// Packs only what Chrome needs into dist/salary-extension-<version>.zip
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(`${root}manifest.json`, 'utf8'));
mkdirSync(`${root}dist`, { recursive: true });
const out = `dist/salary-extension-${version}.zip`;
rmSync(`${root}${out}`, { force: true });
execFileSync('zip', ['-r', '-q', out, 'manifest.json', 'src', 'icons', '-x', 'icons/icon.svg', '-x', '*.DS_Store'], { cwd: root, stdio: 'inherit' });
console.log(out);
