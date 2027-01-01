import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { document: window.document, Node: window.Node, window });
const { toolPage } = await import('../../ui/js/page.js');
const { Session } = await import('../../ui/js/session.js');
const { whatgrew } = await import('../../ui/js/pages/whatgrew.js');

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
