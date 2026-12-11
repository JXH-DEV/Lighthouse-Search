// Copies what a Hugging Face Docker Space needs into a folder, ready to commit and push.
// Usage: node deploy/huggingface/prepare.mjs <folder of your cloned Space>
import { cpSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const target = resolve(process.argv[2] ?? '');
if (!process.argv[2]) {
  console.error('Usage: node deploy/huggingface/prepare.mjs <folder of your cloned Space>');
  process.exit(1);
}

mkdirSync(target, { recursive: true });
for (const name of ['LICENSE', 'package.json', 'server.js']) copyFileSync(join(root, name), join(target, name));
for (const name of ['src', 'public', 'presets']) cpSync(join(root, name), join(target, name), { recursive: true });
mkdirSync(join(target, 'deploy', 'searxng'), { recursive: true });
mkdirSync(join(target, 'deploy', 'huggingface'), { recursive: true });
copyFileSync(join(root, 'deploy', 'searxng', 'settings.yml'), join(target, 'deploy', 'searxng', 'settings.yml'));
copyFileSync(join(root, 'deploy', 'huggingface', 'start.sh'), join(target, 'deploy', 'huggingface', 'start.sh'));
copyFileSync(join(root, 'deploy', 'huggingface', 'Dockerfile'), join(target, 'Dockerfile'));
copyFileSync(join(root, 'deploy', 'huggingface', 'SPACE_README.md'), join(target, 'README.md'));
console.log(`Space files written to ${target}`);
