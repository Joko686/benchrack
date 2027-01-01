// Makes the folder that tests/window/real-tools.mjs works on, and that the screenshots show.
//
//   node scripts/samples.mjs FOLDER

import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const folder = resolve(process.argv[2] ?? 'samples');
cpSync(new URL('../tests/window/samples', import.meta.url), folder, { recursive: true });
mkdirSync(join(folder, 'growth'), { recursive: true });

// Enough rows that writing them takes a while, so that crashdummy can interrupt it.
let rows = 'minute,sensor,celsius\n';
for (let i = 0; i < 20_000; i += 1) rows += `${i},${'abcd'[i % 4]},${(20 + Math.sin(i / 50)).toFixed(2)}\n`;
writeFileSync(join(folder, 'readings', 'readings.csv'), rows);
