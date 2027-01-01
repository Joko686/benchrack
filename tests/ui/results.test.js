import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { parseHTML } from 'linkedom';

/** @type {any} */
let pages;
const load = (name) => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8'));
const live = { segments: [], text: '', files: null, tick: 0 };

before(async () => {
  const { window } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(globalThis, { document: window.document, Node: window.Node, window });
  const [a, b, c, d] = await Promise.all(['crashdummy', 'argbreak', 'whatgrew', 'redtape'].map((p) => import(`../../ui/js/pages/${p}.js`)));
  pages = { ...a, ...b, ...c, ready: a.ready, shortener: b.shortener, lines: b.lines, pieces: b.pieces, below: c.below, reason: c.reason, title: d.title, sides: d.sides, unclear: d.unclear, redtape: d.redtape };
});

/** The view as one element. */
function show(result) {
  const box = document.createElement('div');
  box.append(...result.view.flat(3).filter((n) => n && typeof n === 'object'));
  return box;
}

test('crashdummy: stars, counts, findings and the command to repeat them', () => {
  const report = load('crashdummy');
  const result = pages.crashdummy.result(report, live, {});
  const box = show(result);
  assert.equal(result.summary, 'python convert.py: 3 of 5 stars');
  assert.match(box.textContent, /2 checks failed, 13 passed, 1 skipped/);
  assert.match(box.textContent, /limits the rating to 3 stars/);
  assert.deepEqual([...box.querySelectorAll('h2')].map((e) => e.textContent), report.checks.filter((c) => c.verdict === 'fail').map((c) => c.title));
  const failed = report.checks.filter((c) => c.verdict === 'fail').flatMap((c) => c.findings.map((f) => f.reproduce));
  assert.deepEqual([...box.querySelectorAll('code')].map((e) => e.textContent), failed);
  assert.equal(result.strip.length, 16);
  assert.equal(result.strip.filter((s) => s.kind === 'bad').length, 2);
  assert.equal(result.strip.filter((s) => s.kind === 'skip').length, 1);
});

test('crashdummy: no rating comes with the reason', () => {
  const report = { ...load('crashdummy'), rating: null, checks: [], baseline: { problem: 'the command fails with exit code 1' } };
  const result = pages.crashdummy.result(report, live, {});
  assert.match(show(result).textContent, /Not ratedThe command fails with exit code 1\./);
  assert.match(result.summary, /not rated/);
});

test('crashdummy: app mode is offered only if the tool knows it', () => {
  const listeners = [];
  const saved = {};
  const form = (values, windows) => {
    const box = document.createElement('div');
    box.append(...pages.crashdummy.fields({ values, windows, bridge: {}, onDrop() {}, save: (v) => Object.assign(saved, v), watch: (l) => listeners.push(l) }));
    return box;
  };
  const box = form({ mode: 'app' }, true);
  const choice = box.querySelector('.segments').parentElement;
  assert.ok(choice.hidden);
  assert.match(box.textContent, /about 100 times/);
  listeners.at(-1)(['app']);
  assert.ok(!choice.hidden);
  assert.match(box.textContent, /real settings stay untouched/);
  assert.equal(saved.ready, 'window');
  form({ mode: 'app' }, false);
  assert.equal(saved.ready, 'port');
  const values = { command: 'x', folder: '', mode: 'app', ready: 'port', readyText: ' 80 ' };
  assert.deepEqual(pages.crashdummy.request(values, ['app']), { command: 'x', folder: '', app: true, ready: 'port:80', data: '' });
  assert.equal(pages.crashdummy.request({ ...values, data: 'C:/settings' }, ['app', 'data']).data, 'C:/settings');
  assert.deepEqual(pages.crashdummy.request(values, []), { command: 'x', folder: '' });
  assert.equal(pages.ready({ ready: 'window', readyText: '' }), 'window');
  assert.equal(pages.ready({ ready: 'window', readyText: 'Inbox' }), 'window:Inbox');
});

test('crashdummy: a failure folder can be opened', () => {
  const report = load('crashdummy');
  const opened = [];
  report.checks.find((c) => c.verdict === 'fail').findings[0].folder = 'C:/kept/kill-torn-1';
  const box = show(pages.crashdummy.result(report, live, { openFolder: (path) => opened.push(path) }));
  assert.match(box.textContent, /look through it first/);
  const buttons = [...box.querySelectorAll('button')].filter((b) => b.textContent === 'Open failure folder');
  assert.equal(buttons.length, 1);
  buttons[0].click();
  assert.deepEqual(opened, ['C:/kept/kill-torn-1']);
});

test('crashdummy: says so when a failure folder is gone', async () => {
  const report = load('crashdummy');
  report.checks.find((c) => c.verdict === 'fail').findings[0].folder = 'C:/kept/kill-torn-1';
  const box = show(pages.crashdummy.result(report, live, { openFolder: () => Promise.reject('It is not there any more.') }));
  const button = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Open failure folder');
  button.click();
  await new Promise((done) => setTimeout(done, 0));
  assert.equal(button.parentElement.querySelector('[role=status]').textContent, 'It is not there any more.');
});

test('argbreak: says what came out when an option was tried', () => {
  const report = load('argbreak');
  const finding = report.scan.hits[0].finding;
  for (const [answer, text] of [['rejected', 'rejected.'], ['accepted', 'still accepted.'], ['not-tried', 'not tried (sounds like an action).'], ['constructor', 'help text.']]) {
    finding.probe = { answer, detail: answer === 'not-tried' ? 'sounds like an action' : undefined };
    assert.ok(show(pages.argbreak.result(report, live)).textContent.includes(text), text);
  }
});

test('argbreak: the affected line, the marked word and the explanation', () => {
  const result = pages.argbreak.result(load('argbreak'), live);
  const box = show(result);
  assert.match(box.textContent, /1 of your lines breaks/);
  assert.equal(box.querySelector('h2').textContent, 'deploy.sh, line 4');
  assert.deepEqual([...box.querySelectorAll('mark')].map((e) => e.textContent), ['--confirm']);
  assert.match(box.textContent, /--confirm was renamed to --yes\./);
  assert.match(box.textContent, /One more change that none of your scripts use/);
  assert.deepEqual([...box.querySelectorAll('[aria-pressed]')].map((e) => e.textContent), ['Breaking, 2', 'Risky, 1', 'Compatible, 1']);
  assert.deepEqual(result.strip.map((s) => s.kind), ['bad', 'good', 'good']);
});

test('argbreak: without scripts all changes are listed', () => {
  const report = load('argbreak');
  delete report.scan;
  const box = show(pages.argbreak.result(report, live));
  assert.match(box.textContent, /2 breaking changes/);
  assert.equal(box.querySelectorAll('li').length, 2);
});

test('argbreak: files are named without the folder they share', () => {
  const short = (...files) => files.map(pages.shortener(files));
  assert.deepEqual(short('C:/work/a.sh', 'C:/work/ci/b.yml'), ['a.sh', 'ci/b.yml']);
  assert.deepEqual(short('C:\\work\\a\\x.sh', 'C:\\work\\b\\x.sh'), ['a/x.sh', 'b/x.sh']);
  assert.deepEqual(short('/srv/deploy.sh'), ['deploy.sh']);
  assert.deepEqual(short('C:/a.sh', 'D:/a.sh'), ['C:/a.sh', 'D:/a.sh']);
  assert.deepEqual(short('ci/b.yml'), ['ci/b.yml']);
  assert.deepEqual(short(), []);
});

test('argbreak: marks count characters, not bytes or UTF-16 units', () => {
  const hit = (column, width) => ({ column, width });
  const pieces = pages.pieces({ text: '  😀ü tool --old x', hits: [hit(11, 5), hit(99, 4)] });
  assert.deepEqual(pieces, [{ text: '😀ü tool ', marked: false }, { text: '--old', marked: true }, { text: ' x', marked: false }]);
});

test('whatgrew: growth, sizes and likely causes', () => {
  const result = pages.whatgrew.result(load('whatgrew'));
  const box = show(result);
  assert.match(box.textContent, /1\.4 GiB more than a moment ago/);
  assert.match(box.textContent, /3\.6 GiB then, 5\.0 GiB now/);
  const rows = [...box.querySelectorAll('li')];
  assert.equal(rows.length, 7);
  assert.match(rows[0].textContent, /^\+1\.4 GiBAppData\\Local\\Docker/);
  assert.match(rows[1].textContent, /^-900 MiB.*Deleted$/);
  assert.match(rows[3].textContent, /New, likely npm packages/);
  assert.match(rows[6].textContent, /^0 B.*Likely moved from Pictures\\2025/);
  assert.equal(result.strip.length, 6);
});

test('whatgrew: the first scan is no growth', () => {
  const result = pages.whatgrew.result(load('whatgrew-first'));
  const box = show(result);
  assert.match(box.textContent, /First snapshot stored/);
  assert.doesNotMatch(box.textContent, /\+|more than/);
  assert.match(result.summary, /first snapshot/);
});

test('whatgrew: paths are shown from the scanned folder on', () => {
  assert.equal(pages.below('C:\\', 'C:\\Users\\a'), 'Users\\a');
  assert.equal(pages.below('/', '/var/log'), 'var/log');
  assert.equal(pages.below('/home/a', '/home/ab/x'), '/home/ab/x');
  assert.equal(pages.below('/home/a', '/home/a'), 'This folder itself');
});

test('text of a tool never becomes HTML', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const poison = (value, key) => {
    if (typeof value === 'string') return ['severity', 'verdict', 'change', 'scope', 'created'].includes(key) ? value : evil + value;
    if (Array.isArray(value)) return value.map((v) => poison(v, key));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, poison(v, k)]));
    return value;
  };
  for (const name of ['crashdummy', 'argbreak', 'whatgrew']) {
    const box = show(pages[name].result(poison(load(name), ''), live, {}));
    assert.equal(box.querySelector('img'), null, name);
    assert.ok(box.textContent.includes(evil), name);
  }
});

test('redtape: both sides of an old line, a failure, and what did not run', () => {
  const report = load('redtape');
  const result = pages.redtape.result(report, live, {}, { request: {}, again() {} });
  const box = show(result);
  assert.equal(result.summary, 'README.md: 1 of 4 commands is out of date, 1 failed');
  assert.deepEqual(result.strip.map((s) => s.kind), ['bad', 'good', 'bad', 'good']);
  assert.deepEqual([...box.querySelectorAll('h2')].map((e) => e.textContent), ['README.md, line 5: python --version', 'README.md, line 9: python -c "import sys; sys.exit(3)"']);
  assert.equal(box.querySelector('mark').textContent, '3.1.0');
  assert.equal(box.querySelector('strong').textContent, report.commands[0].output[0].split(' ')[1]);
  assert.match(box.textContent, /Ended with exit code 3, the README expects exit code 0\./);
  assert.match(box.textContent, /pic-light\.svg: does not exist/);
  assert.match(box.textContent, /1 command without the comment, which did not run/);
  // redtape would refuse to write as long as a command fails.
  assert.equal(box.querySelector('.go'), null);
});

test('redtape: the README can be updated once no command fails', () => {
  const report = load('redtape');
  report.commands = report.commands.filter((c) => c.status !== 'failed');
  Object.assign(report, { total: 3, failed: 0 });
  const asked = [];
  const box = show(pages.redtape.result(report, live, {}, { request: {}, again: (more) => asked.push(more) }));
  assert.match(box.textContent, /writes the new output and 2 images, and runs them once more.*is added to it/);
  box.querySelector('.go').click();
  assert.deepEqual(asked, [{ update: true }]);
});

test('redtape: no update while it is not clear what a ... stands for', () => {
  const report = load('redtape');
  report.commands = report.commands.filter((c) => c.status !== 'failed');
  Object.assign(report, { total: 3, failed: 0 });
  const [old] = report.commands;
  const page = () => show(pages.redtape.result(report, live, {}, { request: {}, again() {} }));
  // What a ... stands for is the same on both sides, and no reason to refuse.
  old.changes.push({ kind: 'same', line: null, text: '...' }, { kind: 'printed', line: null, text: '...' });
  assert.match(page().querySelector('.card').textContent, /leaves out with \.\.\. or ignores is shown as printed/);
  assert.notEqual(page().querySelector('.go'), null);
  old.changes.push({ kind: 'readme', line: 8, text: '...' });
  assert.equal(page().querySelector('.go'), null);
  assert.match(page().textContent, /the \.\.\. in line 8 stands for now\. Change that part of the README by hand/);
});

test('redtape: the title for every outcome', () => {
  const of = (total, outdated, failed, images = [], updated = false) => pages.title({ total, outdated, failed, images }, updated);
  assert.equal(of(0, 0, 0), 'No marked commands');
  assert.equal(of(1, 0, 0), 'The command matches');
  assert.equal(of(5, 2, 0), '2 of 5 commands are out of date');
  assert.equal(of(5, 0, 1), '1 of 5 commands failed');
  assert.equal(of(5, 0, 0, [], true), 'README is up to date, all 5 commands match');
  assert.equal(of(5, 0, 0, [{ status: 'missing' }]), 'All 5 commands match, but 1 image is out of date');
});

test('redtape: lines are compared word by word where they replace each other', () => {
  const text = (lines) => lines.map((line) => line.map((p) => (p.marked ? `[${p.text}]` : p.text)).join(''));
  const line = (kind, value) => ({ kind, text: value, line: null });
  const { readme, printed } = pages.sides([
    line('same', 'head'), line('readme', 'took 1 s, ok'), line('printed', 'took 20 s, ok'), line('printed', 'extra'),
    line('same', 'mid'), line('readme', 'gone'), line('same', 'end'), line('readme', 'a a'), line('printed', 'a a a'),
  ]);
  assert.deepEqual(text(readme), ['head', 'took [1] s, ok', 'mid', '[gone]', 'end', 'a a']);
  assert.deepEqual(text(printed), ['head', 'took [20] s, ok', '[extra]', 'mid', 'end', 'a a[ a]']);
});
