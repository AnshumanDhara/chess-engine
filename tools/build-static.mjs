// Vercel (and any static host) serves only the output folder. The web app imports the engine from
// "/src/engine/...", so copy the engine into public/src/ at build time. No bundler needed.
import { cpSync, rmSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dest = path.join(root, 'public', 'src', 'engine');
rmSync(path.join(root, 'public', 'src'), { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(path.join(root, 'src', 'engine'), dest, { recursive: true });
console.log('Copied src/engine -> public/src/engine');
