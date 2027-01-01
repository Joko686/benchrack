import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ago, change, duration, size } from '../../ui/js/format.js';
import { begin, commands, checks, files, phases, waiting } from '../../ui/js/run.js';
import { fit } from '../../ui/js/strip.js';

const step = (fields) => ({ event: 'step', name: '', done: 0, total: null, message: '', ...fields });
const kinds = (live) => live.segments.map((s) => s.kind).join(' ');

test('checks fill the strip one by one', () => {
  let live = checks(begin(), step({ name: 'baseline', total: 3, message: 'Normal run' }));
  assert.equal(live.text, 'Normal run');
  live = checks(live, step({ name: 'a', total: 3, message: 'First' }));
  assert.equal(live.text, 'Checking 1 of 3: First');
  assert.equal(kinds(live), 'active idle idle');
  live = checks(live, step({ name: 'a', done: 1, total: 3, message: 'two files are cut off', verdict: 'fail' }));
  assert.equal(live.text, 'Checked 1 of 3: First');
  assert.equal(live.segments[0].name, 'First: two files are cut off');
  assert.equal(kinds(live), 'bad idle idle');
  live = checks(live, step({ name: 'b', done: 1, total: 3, message: 'Second' }));
  live = checks(live, step({ name: 'b', done: 2, total: 3, message: 'Second', verdict: 'pass' }));
  assert.equal(kinds(live), 'bad good idle');
});

test('the normal runs before and after the checks are no check', () => {
  let live = checks(begin(), step({ name: 'baseline', total: 2, message: 'normal runs' }));
  assert.equal(live.text, 'Normal runs');
  assert.equal(kinds(live), 'idle idle');
  live = checks(live, step({ name: 'control', done: 2, total: 2, message: 'one more normal run' }));
  assert.equal(live.text, 'One more normal run');
  assert.equal(kinds(live), 'seen seen');
});

test('checks without verdicts are still counted', () => {
  const live = checks(begin(), step({ done: 2, total: 4, message: 'Third' }));
  assert.equal(kinds(live), 'seen seen active idle');
});

test('odd numbers do no harm', () => {
  assert.equal(checks(begin(), step({ done: 9, total: 2, verdict: 'pass' })).segments.length, 2);
  assert.ok(checks(begin(), step({ total: 1e15 })).segments.length <= 10_000);
  assert.equal(checks(begin(), step({ done: 1, total: 1, verdict: 'constructor' })).segments[0].kind, 'seen');
});

test('a silent tool still shows that it runs', () => {
  const live = waiting(waiting(begin(), 2000), 62_000);
  assert.equal(live.text, 'Running, 1 min 2 s');
  assert.equal(live.segments.filter((s) => s.kind === 'seen').length, 3);
});

test('the phases of a comparison share the strip', () => {
  const line = (event, name, done, total, message = event) => ({ event, name, done, total, message });
  const full = (live) => live.segments.filter((s) => s.kind === 'seen').length;
  let live = phases(begin(), line('started', 'compare', 0, 3));
  live = phases(live, line('started', 'read-old', 0, 1));
  assert.equal(live.text, '');
  live = phases(live, line('started', 'read-new', 0, 1));
  live = phases(live, line('step', 'read-old', 1, 2, 'read the help of ruff check'));
  assert.equal(live.text, 'Read the help of ruff check');
  assert.equal(full(live), 4);
  live = phases(live, line('step', 'read-new', 1, 2, 'read the help of ruff'));
  assert.equal(full(live), 8);
  live = phases(live, line('step', 'read-new', 1, 50, 'read the help of ruff'));
  assert.equal(full(live), 8);
  for (const name of ['read-old', 'read-new']) live = phases(live, line('finished', name, 50, 50));
  live = phases(live, line('started', 'probe', 0, null));
  assert.equal(full(live), 16);
  live = phases(live, line('finished', 'probe', 0, 0));
  live = phases(live, line('finished', 'compare', 3, 3));
  assert.equal(full(live), 24);
  assert.equal(full(phases(begin(), line('step', 'scan', 5, 0))), 0);
});

test('a scan is measured by the last one', () => {
  assert.equal(files(begin(), { event: 'started', name: 'scan', done: 0, total: null, message: 'scanning C:/work' }).text, 'Scanning C:/work');
  const live = files(begin(1000), step({ done: 500, message: '500 files' }));
  assert.equal(live.segments.filter((s) => s.kind === 'seen').length, 12);
  const more = files(live, step({ done: 5000 }));
  assert.equal(more.segments.filter((s) => s.kind === 'seen').length, 24);
  const unknown = files(begin(), step({ done: 500 }));
  assert.equal(unknown.segments.filter((s) => s.kind === 'seen').length, 3);
});

test('long strips keep their worst step', () => {
  const many = Array.from({ length: 5000 }, (_, i) => ({ name: String(i), kind: i === 4321 ? 'bad' : 'good' }));
  const bars = fit(many);
  assert.equal(bars.length, 240);
  assert.deepEqual(bars.filter((b) => b.kind === 'bad').map((b) => b.name), ['4321']);
});

test('sizes and times', () => {
  assert.deepEqual([0, 1023, 1024, 1536, 943718400, 1468006400, 1048575].map(size), ['0 B', '1023 B', '1.0 KiB', '1.5 KiB', '900 MiB', '1.4 GiB', '1.0 MiB']);
  assert.deepEqual([1024, -1024, 0].map(change), ['+1.0 KiB', '-1.0 KiB', '0 B']);
  const from = '2027-01-01T00:00:00Z';
  assert.equal(ago(from, '2027-01-01T00:00:20Z'), 'a moment ago');
  assert.equal(ago(from, '2027-01-01T01:00:00Z'), '60 minutes ago');
  assert.equal(ago(from, '2027-01-02T00:00:00Z'), '24 hours ago');
  assert.equal(ago(from, '2027-01-08T00:00:00Z'), '7 days ago');
  assert.equal(ago('x', from), 'before');
  assert.deepEqual([20, 62_327].map(duration), ['1 s', '1 min 2 s']);
});

test('redtape says which command runs, as it is written', () => {
  const step = (done, message) => ({ event: 'step', name: 'check', done, total: 3, message });
  let live = commands(begin(), { event: 'started', name: 'check', done: 0, total: 3, message: '/home/ada/README.md' });
  live = commands(live, step(0, 'mytool --version'));
  live = commands(live, step(1, 'mytool list'));
  assert.equal(live.text, 'Running 2 of 3: mytool list');
  assert.deepEqual(live.segments.map((s) => s.kind), ['seen', 'active', 'idle']);
  live = commands(live, { event: 'finished', name: 'check', done: 3, total: 3, message: '' });
  assert.equal(live.segments.length, 3);
});
