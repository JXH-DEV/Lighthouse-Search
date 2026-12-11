import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { validatePolicy } from './policy.js';

// One JSON file, read on every request, so hand edits apply without a restart.
export function fileStore(file, seedFile) {
  return {
    async load() {
      const text = await readFile(file, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return readFile(seedFile, 'utf8');
      });
      // a bad file throws: better no search than searching with half the rules
      return validatePolicy(JSON.parse(text));
    },
    async save(policy) {
      await mkdir(dirname(file), { recursive: true });
      // write then rename, so a crash can't leave half a file
      const temp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
      await writeFile(temp, `${JSON.stringify(policy, null, 2)}\n`, { mode: 0o600 });
      await rename(temp, file).catch(async error => {
        await rm(temp, { force: true });
        throw error;
      });
    },
  };
}
