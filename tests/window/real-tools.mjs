// Runs the built program with the real tools, by mouse, and compares what the window
// shows with what the command line says. Windows only.
//
//   node tests/window/real-tools.mjs target/debug/benchrack.exe SAMPLES [WORD [not]]
//
// SAMPLES is a folder made by scripts/samples.mjs, and the tools are in the folder `tools`
// beside the program. With WORD, only the tests with
// this word in their name run, with `not` all others, so that several windows can share the work.

import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { App } from '../../scripts/drive.mjs';

const program = resolve(process.argv[2] ?? 'target/debug/benchrack.exe');
const samples = resolve(process.argv[3] ?? 'samples');
const tool = (name) => join(dirname(program), 'tools', `${name}.exe`);
const data = mkdtempSync(join(tmpdir(), 'benchrack-growth-'));
const env = { ...process.env, WHATGREW_DATA: data };

/** Whether this version of a tool knows an option. */
const knows = (name, option) => spawnSync(tool(name), ['--help'], { encoding: 'utf8' }).stdout.includes(option);

/** The report that the command line prints. */
function report(name, args, cwd = samples) {
  const { stdout } = spawnSync(tool(name), args, { encoding: 'utf8', env, cwd });
  return JSON.parse(stdout);
}

/** The same while the window is busy with its own run. */
function reportLater(name, args, cwd) {
  const child = spawn(tool(name), args, { env, cwd, stdio: ['ignore', 'pipe', 'ignore'] });
  let text = '';
  child.stdout.setEncoding('utf8').on('data', (part) => { text += part; });
  return new Promise((done) => child.on('close', () => done(JSON.parse(text))));
}

const tests = {
  async 'crashdummy shows the rating of the command line'(app) {
    await app.click('nav button', 'crashdummy');
    await app.see('.status', 'Ready');
    await app.type('#field-command', 'python convert.py');
    await app.type('#field-folder', join(samples, 'readings'));
    await app.click('.go');
    await app.see('.stop', 'Cancel');
    const asked = reportLater('crashdummy', ['--json', '--', 'python', 'convert.py'], join(samples, 'readings'));
    if (knows('crashdummy', '--progress')) {
      await app.see('.status', 'of 16', 60);
      await app.see('.run .strip .bad', '', 60);
    }
    await app.see('.status', 'Finished', 240);
    const expected = await asked;
    await app.click('nav .brand');
    await app.see('.row', `python convert.py: ${expected.rating.stars} of 5 stars`);
    await app.click('nav button', 'crashdummy');
    assert.equal(await app.text('.headline'), `${expected.rating.stars} of 5`);
    const shown = await app.run(`[...document.querySelectorAll('.card h2')].map((e) => e.textContent)`);
    const failed = expected.checks.filter((c) => c.verdict === 'fail' || c.verdict === 'warn').map((c) => c.title);
    assert.deepEqual(shown, failed);
    assert.equal(await app.run(`document.querySelectorAll('.run .strip span').length`), expected.checks.length);
    if (knows('crashdummy', '--bundle')) {
      await app.see('.card button', 'Open failure folder');
      assert.equal(readdirSync(join(app.data, 'failures')).length, 1);
    }
  },

  async 'crashdummy tests an app that stays open'(app) {
    if (!knows('crashdummy', '--app')) return 'this version has no --app';
    await app.click('nav button', 'crashdummy');
    await app.see('.go:enabled');
    await app.click('.segments button', 'App that stays open');
    await app.type('#field-command', 'python -m http.server 8123 --bind 127.0.0.1');
    await app.type('#field-folder', '');
    await app.click('#field-ready');
    await app.key('ArrowDown', 'ArrowDown', 40);
    await app.key('Enter');
    await app.see('label', 'Port');
    await app.type('#field-readyText', '8123');
    await app.click('.go');
    await app.see('.status', 'Finished', 240);
    await app.see('.headline', 'of 5');
    await app.click('.segments button', 'Command');
  },

  async 'argbreak shows the lines of the command line'(app) {
    const [old, next, scripts] = ['old.json', 'new.json', 'deploy.sh'].map((f) => join(samples, 'versions', f));
    await app.click('nav button', 'argbreak');
    await app.see('.status', 'Ready');
    await app.type('#field-old', old);
    await app.type('#field-new', next);
    await app.type('#field-scripts', scripts);
    await app.click('.go');
    await app.see('.status', 'Finished', 60);
    const expected = report('argbreak', ['scan', '--json', '--', old, next, scripts]);
    for (const severity of ['breaking', 'risky', 'compatible']) {
      const findings = expected.findings.filter((f) => f.severity === severity);
      await app.click('.segments button', `${severity[0].toUpperCase()}${severity.slice(1)}, ${findings.length}`);
      const text = await app.run(`document.querySelector('.page .page:last-of-type').textContent`);
      for (const finding of findings) assert.ok(text.includes(finding.message), finding.message);
    }
    await app.click('.segments button', 'Breaking');
    const hit = expected.scan.hits[0];
    assert.equal(await app.text('mark'), Array.from(hit.text).slice(hit.column - 1, hit.column - 1 + hit.width).join(''));
  },

  async 'whatgrew shows the growth of the command line'(app) {
    const folder = join(samples, 'growth');
    mkdirSync(folder, { recursive: true });
    for (const name of readdirSync(folder)) rmSync(join(folder, name), { recursive: true });
    writeFileSync(join(folder, 'server.log'), Buffer.alloc(3 << 20, 1));
    writeFileSync(join(folder, 'old.iso'), Buffer.alloc(5 << 20, 1));
    await app.click('nav button', 'whatgrew');
    await app.see('.status', 'Ready');
    await app.type('#field-folder', folder);
    await app.click('.go');
    await app.see('.headline', 'First snapshot stored', 60);
    appendFileSync(join(folder, 'server.log'), Buffer.alloc(9 << 20, 1));
    rmSync(join(folder, 'old.iso'));
    await app.click('.go');
    await app.see('.headline', '4.0 MiB more', 60);
    const expected = report('whatgrew', ['diff', folder, '--json']);
    const shown = await app.run(`[...document.querySelectorAll('.growth li .where span:first-child')].map((e) => e.textContent)`);
    assert.deepEqual(shown, expected.changes.map((c) => c.path.slice(folder.length + 1)));
    assert.deepEqual(await app.run(`[...document.querySelectorAll('.growth .size')].map((e) => e.textContent)`), ['+9.0 MiB', '-5.0 MiB']);
  },

  async 'redtape keeps a ... of the README, and explains when it cannot'(app) {
    const file = join(samples, 'readme', 'DOTS.md');
    const write = (...lines) => writeFileSync(file, ['<!-- redtape files=example -->', '```console', '$ python tally.py --list numbers.txt', ...lines, '```', ''].join('\n'));
    write('tally 1.0.0', '7', '...', '13', '4 numbers, sum 42');
    await app.click('nav button', 'redtape');
    await app.see('.go:enabled');
    await app.type('#field-file', file);
    await app.click('.go');
    await app.see('.headline', '1 of 1 command is out of date', 60);
    assert.deepEqual(await app.run(`[...document.querySelectorAll('.sides code')].map((e) => e.textContent)`),
      ['1.0.0', '2.0.0'].map((version) => `tally ${version}\n7\n10\n12\n13\n4 numbers, sum 42`));
    await app.click('.page .page .go', 'Update README');
    await app.see('.headline', 'README is up to date, the command matches', 60);
    const updated = readFileSync(file, 'utf8');
    assert.match(updated, /\ntally 2\.0\.0\n7\n\.\.\.\n13\n4 numbers, sum 42\n/);

    // The last number could be new, or belong to the dots.
    write('tally 2.0.0', '7', '...', '4 numbers, sum 41');
    const before = readFileSync(file, 'utf8');
    await app.click('.go', 'Run again');
    await app.see('.page .page', 'It is not clear which lines the ... in line 6 stands for now', 60);
    assert.equal(await app.run(`[...document.querySelectorAll('button')].some((e) => e.textContent === 'Update README')`), false);
    assert.equal(readFileSync(file, 'utf8'), before);
  },

  async 'redtape finds an old line of a README and updates it'(app) {
    const file = join(samples, 'readme', 'README.md');
    copyFileSync(new URL('samples/readme/README.md', import.meta.url), file);
    await app.click('nav button', 'redtape');
    await app.see('.go:enabled');
    await app.type('#field-file', file);
    await app.click('.go');
    await app.see('.headline', '1 of 3 commands is out of date', 60);
    const expected = report('redtape', ['check', '--json', file]);
    const old = expected.commands.find((c) => c.status === 'outdated');
    assert.equal(await app.text('.card h2'), `README.md, line ${old.line}: ${old.command}`);
    assert.deepEqual(await app.run(`[...document.querySelectorAll('.sides code')].map((e) => e.textContent)`),
      ['readme', 'printed'].map((kind) => old.changes.find((c) => c.kind === kind).text));
    assert.equal(await app.text('mark'), '1.0.0');
    await app.click('.page .page .go', 'Update README');
    await app.see('.headline', 'README is up to date, all 3 commands match', 60);
    assert.match(readFileSync(file, 'utf8'), /^tally 2\.0\.0\r?$/m);
  },

  async 'cancelling ends the tool and keeps the window'(app) {
    await app.click('nav button', 'crashdummy');
    await app.see('.go:enabled');
    await app.type('#field-command', 'python convert.py');
    await app.type('#field-folder', join(samples, 'readings'));
    await app.click('.go');
    await new Promise((done) => setTimeout(done, 3000));
    await app.click('.stop');
    await app.see('.status', 'Cancelled', 15);
    // Another window may test at the same time, with other samples.
    const list = execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter "Name='crashdummy.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${join(samples, 'readings')}') }).Count`], { encoding: 'utf8' });
    assert.equal(list.trim(), '0');
    await app.see('.go', 'Start crash test');
  },

  async 'the start page shows the last results'(app) {
    await app.click('nav .brand');
    await app.see('.row', '1 of your lines breaks');
    await app.see('.row', 'more than a moment ago');
    await app.see('.row', 'README.md: README is up to date');
  },

  async 'everything can be reached with the keyboard'(app) {
    await app.click('nav .brand');
    for (let i = 0; i < 2; i += 1) await app.key('Tab');
    assert.match(await app.run('document.activeElement.textContent'), /argbreak/);
    await app.key('Enter');
    await app.see('h1', 'argbreak');
  },
};

const app = await App.open(program, { env: { WHATGREW_DATA: data } });
let failed = 0;
try {
  for (const [name, test] of Object.entries(tests).filter(([name]) => name.includes(process.argv[4] ?? '') !== (process.argv[5] === 'not'))) {
    try {
      const skipped = await test(app);
      console.log(skipped ? `skip  ${name}: ${skipped}` : `ok    ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL  ${name}\n${error.stack}`);
    }
  }
  if (app.problems.length > 0) {
    failed += 1;
    console.log(`FAIL  the page reported problems\n${app.problems.join('\n')}`);
  }
} finally {
  const code = await app.close();
  if (code !== 0) {
    failed += 1;
    console.log(`FAIL  the window did not close properly: ${code}`);
  }
  rmSync(data, { recursive: true, force: true });
}
process.exit(failed === 0 ? 0 : 1);
