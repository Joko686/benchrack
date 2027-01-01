// Makes the pictures of the README: real runs of the real tools on made-up files. Windows only.
//
//   node scripts/screenshots.mjs PROGRAM FOLDER
//
// FOLDER appears in the pictures, so it should be a neutral one. It must not exist yet
// and is removed at the end.

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { App } from './drive.mjs';

const [program, folder] = [resolve(process.argv[2] ?? ''), resolve(process.argv[3] ?? 'C:\\Users\\Public\\demo')];
const [WIDTH, HEIGHT] = [1100, 640];
const out = fileURLToPath(new URL('../docs/images/', import.meta.url));
if (existsSync(folder)) throw new Error(`${folder} exists already`);
mkdirSync(out, { recursive: true });
execFileSync(process.execPath, [fileURLToPath(new URL('samples.mjs', import.meta.url)), folder]);

/** Makes a file bigger. @param {string} path @param {number} mib */
function grow(path, mib) {
  const file = join(folder, 'growth', path);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, Buffer.alloc(mib << 20, 7));
}

const app = await App.open(program, { env: { WHATGREW_DATA: join(folder, 'snapshots') } });
/** One picture per colour scheme. */
async function both(name) {
  // As tall as the page, so that the side navigation is whole as well.
  await app.size(WIDTH, HEIGHT);
  await app.size(WIDTH, await app.run('document.documentElement.scrollHeight'));
  for (const theme of ['light', 'dark']) {
    if (await app.run(`document.querySelector('nav .theme').textContent.includes('${theme}')`)) await app.click('nav .theme');
    // Otherwise the button that was clicked last stays lit.
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await app.run('document.activeElement?.blur()');
    await app.shot(join(out, `${name}-${theme}.png`));
  }
}
try {
  await app.size(WIDTH, HEIGHT);

  grow('Downloads/installer.iso', 60);
  grow('projects/shop/target/debug.bin', 30);
  grow('logs/server.log', 4);
  await app.click('nav button', 'whatgrew');
  await app.see('.go:enabled');
  await app.type('#field-folder', join(folder, 'growth'));
  await app.click('.go');
  await app.see('.headline', 'First snapshot', 60);
  grow('projects/shop/target/debug.bin', 85);
  grow('logs/server.log', 41);
  grow('projects/shop/node_modules/all.js', 23);
  rmSync(join(folder, 'growth', 'Downloads', 'installer.iso'));
  await app.click('.go');
  await app.see('.headline', 'more', 60);
  await both('whatgrew');

  await app.click('nav button', 'argbreak');
  await app.see('.go:enabled');
  await app.type('#field-old', join(folder, 'versions', 'old.json'));
  await app.type('#field-new', join(folder, 'versions', 'new.json'));
  await app.type('#field-scripts', join(folder, 'versions', 'deploy.sh'));
  await app.click('.go');
  await app.see('.status', 'Finished', 60);
  await both('argbreak');

  await app.click('nav button', 'redtape');
  await app.see('.go:enabled');
  await app.type('#field-file', join(folder, 'readme', 'README.md'));
  await app.click('.go');
  await app.see('.status', 'Finished', 60);
  await both('redtape');

  await app.click('nav button', 'crashdummy');
  await app.see('.go:enabled');
  await app.type('#field-command', 'python convert.py');
  await app.type('#field-folder', join(folder, 'readings'));
  await app.click('.go');
  await app.see('.status', 'Finished', 240);
  await both('crashdummy');

  await app.click('nav .brand');
  await both('start');
  if (app.problems.length > 0) throw new Error(app.problems.join('\n'));
} finally {
  await app.close();
  rmSync(folder, { recursive: true, force: true });
}
