// The page of one tool: input, start button, strip and result.

import { h } from './dom.js';
import { more } from './parts.js';
import * as store from './store.js';
import { draw, idle } from './strip.js';

/**
 * @typedef {import('./bridge.js').Status} Status
 * @typedef {{ values: Record<string, string>, save: (values: Record<string, string>) => void, bridge: import('./bridge.js').Bridge,
 *   onDrop: (element: HTMLElement, take: (paths: string[]) => void) => void, windows: boolean,
 *   watch: (listener: (can: import('./bridge.js').Ability[]) => void) => void }} Context
 * @typedef {import('./session.js').Page & { name: string, what: string, start: string, needs?: string, defaults: Record<string, string>,
 *   fields: (ctx: Context) => import('./dom.js').Child[], request: (values: Record<string, string>, can: import('./bridge.js').Ability[]) => object }} ToolPage
 */

/**
 * What is known from the last visit. It is checked again each time, but the user does not
 * have to wait for that.
 * @type {Map<string, Status>}
 */
const known = new Map();

/** As long as the slowest double click that Windows allows. */
const DOUBLE_CLICK = 900;

/**
 * @param {ToolPage} page
 * @param {{ bridge: import('./bridge.js').Bridge, session: import('./session.js').Session,
 *   onDrop: Context['onDrop'], announce: (text: string) => void, windows: boolean }} app
 */
export function toolPage(page, { bridge, session, onDrop, announce, windows }) {
  let values = store.input(page.id, page.defaults);
  /** @type {Status | null} */
  let status = known.get(page.id) ?? null;
  /** @type {unknown} */
  let shown = null;
  let started = 0;
  /** @type {((can: import('./bridge.js').Ability[]) => void)[]} */
  const listeners = [];
  const can = () => (status?.state === 'ready' ? status.can : []);

  const save = (/** @type {Record<string, string>} */ changed) => {
    values = { ...values, ...changed };
    store.saveInput(page.id, values);
  };
  const go = h('button', { type: 'submit', class: 'go' }, page.start);
  const stop = h('button', { type: 'button', class: 'stop', onclick: () => {
    // It takes the place of the start button, where a double click would end what it began.
    if (Date.now() - started > DOUBLE_CLICK) session.cancel(page.id);
  } }, 'Cancel');
  const text = h('span', { class: 'status' });
  const strip = h('div', { class: 'strip' });
  const problem = h('div', { hidden: true });
  const used = h('div', { class: 'bar used soft small' });
  const result = h('div', { class: 'page' });
  const form = h('form', { class: 'page', novalidate: true, onsubmit: submit },
    page.fields({ values, save, bridge, onDrop, windows, watch: (listener) => listeners.push(listener) }),
    h('div', { class: 'run' }, h('div', { class: 'bar' }, go, stop, text), strip));

  /** @param {Event} event */
  function submit(event) {
    event.preventDefault();
    if (go.disabled || session.runs.get(page.id)?.state === 'running') return;
    // The button that has the focus is about to disappear.
    const hadFocus = document.activeElement === go;
    started = Date.now();
    session.start(page, page.request(values, can()));
    if (hadFocus) stop.focus();
  }

  function update() {
    const run = session.runs.get(page.id);
    const running = run?.state === 'running';
    const other = session.running !== null && session.running !== page.id ? session.running : null;
    const stopHadFocus = document.activeElement === stop;
    go.hidden = running;
    stop.hidden = !running;
    stop.disabled = running && run.stopping;
    go.disabled = status?.state !== 'ready' || other !== null;
    go.textContent = run?.state === 'done' ? 'Run again' : page.start;
    if (stopHadFocus && !running) go.focus();

    if (running) {
      text.textContent = run.stopping ? 'Stopping' : run.live.text || 'Starting';
      draw(strip, run.live.segments, run.live.text || 'Starting');
    } else if (run?.state === 'done') {
      text.textContent = other ? `Finished, ${other} is running` : 'Finished';
      draw(strip, run.strip.length > 0 ? run.strip : idle(24), 'Result of every step');
    } else {
      text.textContent = run?.state === 'cancelled' ? 'Cancelled' : run?.state === 'failed' ? 'Failed'
        : other ? `${other} is running` : status === null ? 'Looking for the program' : status.state === 'ready' ? 'Ready' : '';
      draw(strip, run ? run.live.segments.map((s) => (s.kind === 'active' ? { ...s, kind: /** @type {const} */ ('idle') } : s)) : idle(24), run ? text.textContent ?? '' : 'Not started');
    }

    // The result keeps its state, such as an opened list, while nothing new has come.
    const view = run?.state === 'done' ? run.view : run?.state === 'failed' || run?.state === 'cancelled' ? run : null;
    if (view !== shown) show(run, view);
    // A result may have a button that starts the tool as well.
    for (const button of result.querySelectorAll('button.go')) button.toggleAttribute('disabled', go.disabled);
  }

  /** @param {import('./session.js').Run | undefined} run @param {unknown} view */
  function show(run, view) {
    shown = view;
    if (run?.state === 'done') {
      result.replaceChildren(...nodes(run.view), ...notes(run.notes));
      announce(`${page.name}: finished. ${result.querySelector('.headline')?.textContent ?? ''}`);
    } else if (run?.state === 'failed') {
      result.replaceChildren(h('section', { class: 'card' }, h('h2', { class: 'bad' }, `${page.name} could not finish`), h('p', {}, run.reason), run.hint && h('p', {}, run.hint),
        run.notes.length > 0 && h('ul', { class: 'lines' }, run.notes.map((note) => h('li', {}, note)))));
      announce(`${page.name}: ${run.reason} ${run.hint}`);
    } else if (run?.state === 'cancelled' && run.hint) {
      result.replaceChildren(h('p', {}, run.hint));
      announce(`${page.name}: cancelled. ${run.hint}`);
    } else {
      result.replaceChildren();
    }
  }

  /** @param {Status} found */
  function setStatus(found) {
    status = found;
    known.set(page.id, found);
    for (const listener of listeners) listener(can());
    problem.replaceChildren(...nodes([trouble(page, found, windows, look, choose, forget, () => bridge.openReleases(page.id))]));
    problem.hidden = problem.childElementCount === 0;
    used.replaceChildren(...nodes([program(page, found, choose, forget)]));
    update();
  }

  const choose = () => change(() => bridge.chooseProgram(page.id));
  const forget = () => change(() => bridge.forgetProgram(page.id));

  /** @param {() => Promise<Status | null>} by */
  async function change(by) {
    try {
      const found = await by();
      if (!found) return;
      setStatus(found);
      // The button that was pressed is gone.
      used.querySelector('button')?.focus();
    } catch (error) {
      setStatus({ state: 'broken', path: '', reason: String(error) });
    }
  }

  async function look() {
    try {
      setStatus(await bridge.status(page.id));
    } catch (error) {
      setStatus({ state: 'broken', path: '', reason: String(error) });
    }
  }

  if (status) setStatus(status);
  else update();
  look();
  return {
    update,
    element: h('div', { class: 'page' },
      h('div', { class: 'head' }, h('h1', {}, page.name), h('p', { class: 'soft' }, page.what)), problem, form, result, used),
  };
}

/** @param {unknown[]} list @returns {Node[]} */
function nodes(list) {
  return /** @type {Node[]} */ (list.flat(3).filter((item) => item instanceof Node));
}

/** @param {string[]} notes */
function notes(notes) {
  return notes.length > 0 ? [more(notes.length === 1 ? 'Show a message of the tool' : `Show ${notes.length} messages of the tool`, notes)] : [];
}

/**
 * Says which program does the work.
 * @param {ToolPage} page
 * @param {Status} status
 * @param {() => void} onChoose
 * @param {() => void} onForget
 */
function program(page, status, onChoose, onForget) {
  if (status.state !== 'ready') return null;
  const where = { bundled: 'included in benchrack', path: `found at ${status.path}`, chosen: `chosen by you: ${status.path}` }[status.origin];
  const button = (/** @type {string} */ label, /** @type {() => void} */ act) => h('button', { type: 'button', class: 'plain', onclick: act }, label);
  return [
    h('span', {}, `${page.name} ${status.version}, ${where}`),
    button('Use another version', onChoose),
    status.origin === 'chosen' && button('Use the included one', onForget),
  ];
}

/**
 * Says what is wrong with the program of a tool and what to do about it.
 * @param {ToolPage} page
 * @param {Status} status
 * @param {boolean} windows
 * @param {() => void} onLook
 * @param {() => void} onChoose
 * @param {() => void} onForget
 * @param {() => void} onDownload
 */
function trouble(page, status, windows, onLook, onChoose, onForget, onDownload) {
  if (status.state === 'ready') return null;
  const [title, text] = {
    missing: () => [`${page.name} was not found`, `It is neither next to benchrack nor in a folder of the PATH. Download it, or choose the program if you already have it.`],
    misfit: () => {
      const s = /** @type {Extract<Status, { state: 'misfit' }>} */ (status);
      return [`${page.name} ${s.version} does not fit`, `benchrack can read the reports of versions from ${s.oldest} up to, but not including, ${s.too_new}. This program is at ${s.path}.`];
    },
    broken: () => {
      const s = /** @type {Extract<Status, { state: 'broken' }>} */ (status);
      return [`${page.name} does not start`, `${s.reason} ${s.path && `The program is at ${s.path}.`}`];
    },
  }[status.state]();
  const button = (/** @type {string} */ label, /** @type {() => void} */ act) => h('button', { type: 'button', class: 'quiet', onclick: act }, label);
  return h('section', { class: 'card', role: 'alert' }, h('h2', {}, title), h('p', {}, text),
    page.needs && !windows && status.state !== 'misfit' && h('p', {}, page.needs),
    h('div', { class: 'bar' }, button('Open download page', onDownload), button('Choose program', onChoose),
      status.state !== 'missing' && button('Use the included one', onForget), button('Look again', onLook)));
}
