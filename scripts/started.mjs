// Starts a built program once. Passes if its window gets ready and if it finds the tools
// that it ships, in the versions of tools.json, and not some others.
//
//   node scripts/started.mjs PROGRAM [TOOL]
//
// TOOL is one that does not run on this system and may be missing.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const program = resolve(process.argv[2] ?? '');
const data = mkdtempSync(join(tmpdir(), 'benchrack-check-'));
const run = spawnSync(program, ['--check'], { encoding: 'utf8', timeout: 120_000, env: { ...process.env, BENCHRACK_DATA: data } });
console.log(run.stdout, run.stderr);
if (run.error) throw run.error;

/** @type {Record<string, { version: string }>} */
const tools = JSON.parse(readFileSync(new URL('../tools.json', import.meta.url), 'utf8'));
const missing = Object.entries(tools).filter(([name, { version }]) =>
  name !== process.argv[3] && !run.stdout.split(/\r?\n/).some((line) => line.startsWith(`${name}: ${version}, `) && /[\\/]tools[\\/]/.test(line)));
for (const [name] of missing) console.log(`${name} is not the one that was shipped`);
// The web view of Windows lets go of its files a moment after the program has ended.
for (let i = 0; i < 20; i += 1) {
  try {
    rmSync(data, { recursive: true, force: true });
    break;
  } catch {
    await new Promise((done) => setTimeout(done, 250));
  }
}
process.exit(run.status === 0 && missing.length === 0 ? 0 : 1);
