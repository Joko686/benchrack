import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { document: window.document, Node: window.Node, window });
const { toolPage } = await import('../../ui/js/page.js');
const { Session } = await import('../../ui/js/session.js');
const { whatgrew } = await import('../../ui/js/pages/whatgrew.js');
const { redtape } = await import('../../ui/js/pages/redtape.js');

const settled = () => new Promise((done) => setTimeout(done, 0));
const ready = (origin, version, path) => ({ state: 'ready', origin, version, path, can: [] });

test('another program can be chosen, and the included one again', async () => {
  const included = ready('bundled', '0.1.0', '/app/tools/whatgrew');
  const bridge = {
    status: async () => included,
    chooseProgram: async () => ready('chosen', '0.2.0', '/home/ada/whatgrew'),
    forgetProgram: async () => included,
  };
  const { element } = toolPage(whatgrew, { bridge, session: new Session(bridge, () => {}), onDrop() {}, announce() {}, windows: false });
  document.body.append(element);
  await settled();
  const used = element.querySelector('.used');
  const press = async (text) => {
    [...used.querySelectorAll('button')].find((b) => b.textContent === text).click();
    await settled();
  };
  assert.match(used.textContent, /^whatgrew 0\.1\.0, included in benchrack/);
  assert.doesNotMatch(used.textContent, /Use the included one/);
  await press('Use another version');
  assert.match(used.textContent, /^whatgrew 0\.2\.0, chosen by you: \/home\/ada\/whatgrew/);
  await press('Use the included one');
  assert.match(used.textContent, /^whatgrew 0\.1\.0, included/);

  bridge.chooseProgram = async () => { throw new Error('The choice could not be stored: full'); };
  await press('Use another version');
  assert.match(element.querySelector('[role=alert]').textContent, /whatgrew does not start.*could not be stored/);
  assert.equal(used.childElementCount, 0);
});

test('an update that was cancelled says so, and waits for a tool that is running', async () => {
  /** @type {(outcome: object) => void} */
  let end = () => {};
  const bridge = { status: async () => ready('bundled', '0.1.0', '/app/tools/redtape'), start: () => new Promise((done) => { end = done; }) };
  const report = { file: 'README.md', total: 1, outdated: 1, failed: 0, unmarked: [], images: [],
    commands: [{ line: 3, command: 'tally', status: 'outdated', reason: null, changes: [], output: [] }] };
  /** @type {{ update: () => void, element: HTMLElement } | null} */
  let page = null;
  const session = new Session(bridge, () => page?.update());
  page = toolPage(redtape, { bridge, session, onDrop() {}, announce() {}, windows: false });
  await settled();
  const { element } = page;
  const button = () => [...element.querySelectorAll('button')].find((b) => b.textContent === 'Update README');
  const finish = async (outcome) => { end(outcome); await settled(); };

  session.start(redtape, { file: 'README.md' });
  await finish({ result: 'report', report, notes: [] });
  assert.equal(button().hasAttribute('disabled'), false);

  session.start(whatgrew, {});
  assert.equal(button().hasAttribute('disabled'), true);
  assert.match(element.querySelector('.status').textContent, /whatgrew is running/);
  await finish({ result: 'cancelled' });
  page.update();
  assert.equal(button().hasAttribute('disabled'), false);

  button().click();
  await finish({ result: 'cancelled' });
  assert.match(element.textContent, /The README may already be updated/);
  session.start(redtape, { file: 'README.md' });
  await finish({ result: 'cancelled' });
  assert.doesNotMatch(element.textContent, /may already be updated/);

  session.start(redtape, { file: 'README.md', update: true });
  await finish({ result: 'failed', reason: 'The README was not updated.', notes: ["README.md:5: it is not clear"], unchanged: true });
  assert.match(element.textContent, /The README was not updated\.README\.md:5: it is not clear/);
  assert.doesNotMatch(element.textContent, /may already be updated/);
});

test('a system without a program for the tool is named', async () => {
  const bridge = { status: async () => ({ state: 'missing' }) };
  const on = async (windows) => {
    const { element } = toolPage(redtape, { bridge, session: new Session(bridge, () => {}), onDrop() {}, announce() {}, windows });
    await settled();
    return element.querySelector('[role=alert]').textContent;
  };
  assert.match(await on(false), /Intel processor.*glibc 2\.38/);
  assert.doesNotMatch(await on(true), /glibc/);
});

test('a double click on the start button does not cancel', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let cancelled = 0;
  let end = () => {};
  const bridge = { status: async () => ready('bundled', '0.2.0', '/app/tools/whatgrew'), start: () => new Promise((done) => { end = done; }), cancel: async () => { cancelled += 1; } };
  let page = null;
  const session = new Session(bridge, () => page?.update());
  page = toolPage(whatgrew, { bridge, session, onDrop() {}, announce() {}, windows: true });
  await settled();
  const { element } = page;
  element.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(session.running, 'whatgrew');
  t.mock.timers.tick(500);
  element.querySelector('.stop').click();
  assert.equal(cancelled, 0);
  t.mock.timers.tick(500);
  element.querySelector('.stop').click();
  assert.equal(cancelled, 1);
  end({ result: 'cancelled' });
  await settled();
});
