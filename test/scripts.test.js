// The page scripts run in a browser, so no other test would notice a syntax error in them.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));

test('every page script parses', async () => {
  const scripts = (await readdir(PUBLIC)).filter(name => name.endsWith('.js'));
  assert.ok(scripts.length >= 3);
  for (const name of scripts) {
    await assert.doesNotReject(promisify(execFile)(process.execPath, ['--check', `${PUBLIC}${name}`]), name);
  }
});
