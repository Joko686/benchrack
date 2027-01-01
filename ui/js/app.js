import { connect } from './bridge.js';
import { h, icon } from './dom.js';
import { toolPage } from './page.js';
import { argbreak } from './pages/argbreak.js';
import { crashdummy } from './pages/crashdummy.js';
import { whatgrew } from './pages/whatgrew.js';
import { Session, tiny } from './session.js';
import * as store from './store.js';
import { idle } from './strip.js';

const PAGES = [crashdummy, argbreak, whatgrew];
/** Shown, but it cannot be started before it has a release. */
const PLANNED = { name: 'redtape', what: 'Runs the commands in your README and checks that the output still matches.', icon: 'M4 2H16V18H4ZM7 6H13M7 10L9 12L13 8' };

// The menu of a browser can load the page again, which would forget a tool that is running.
document.addEventListener('contextmenu', (event) => {
  const text = event.target instanceof Element && event.target.closest('input, textarea');
  if (!text && getSelection()?.isCollapsed !== false) event.preventDefault();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'F5' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r')) event.preventDefault();
});

/** @type {string[]} */
const problems = [];
window.addEventListener('error', (event) => problems.push(event.message));
window.addEventListener('unhandledrejection', (event) => problems.push(String(event.reason)));
document.addEventListener('securitypolicyviolation', (event) => problems.push(`blocked: ${event.violatedDirective} ${event.blockedURI}`));

const element = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const [nav, main, place, announcer] = [element('nav'), element('main'), element('page'), element('announcer')];

const bridge = connect();
/** @type {Map<Element, (paths: string[]) => void>} */
let targets = new Map();
/** @type {(() => void) | null} */
let refresh = null;
/** @type {string} */
let current = 'home';

const session = new Session(bridge, (tool) => {
  if (tool === current || current !== 'home') refresh?.();
  markBusy();
});

/** @param {string} text */
function announce(text) {
  announcer.textContent = text;
}

/** @param {string} id @param {boolean} [focus] */
function open(id, focus = true) {
  current = id;
  targets = new Map();
  const page = PAGES.find((p) => p.id === id);
  if (page) {
    const built = toolPage(page, { bridge, session, announce, windows, onDrop: (area, take) => targets.set(area, take) });
    refresh = built.update;
    place.replaceChildren(built.element);
  } else {
    refresh = null;
    place.replaceChildren(home());
  }
  document.title = page ? (only ? page.name : `${page.name} - benchrack`) : 'benchrack';
  for (const button of nav.querySelectorAll('button[data-page]')) {
    if (button.getAttribute('data-page') === id) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  scrollTo(0, 0);
  if (focus) main.focus({ preventScroll: true });
}

function home() {
  return h('div', { class: 'page home' },
    h('div', { class: 'head' }, h('h1', {}, 'What do you want to check?'), h('p', { class: 'soft' }, 'Pick a tool. Everything runs on this computer.')),
    h('div', { class: 'rows' },
      PAGES.map((page) => {
        const last = store.last(page.id);
        return h('button', { type: 'button', class: 'row', onclick: () => open(page.id) }, ...row(page, last?.strip ?? idle(24), last?.text ?? 'Not run yet'));
      }),
      h('div', { class: 'row planned' }, ...row(PLANNED, idle(24), 'In development'))));
}

/** @param {{ name: string, what: string, icon: string }} tool @param {import('./strip.js').Segment[]} strip @param {string} last */
function row(tool, strip, last) {
  return [
    h('span', { class: 'what' }, icon(tool.icon, 26), h('span', {}, h('span', { class: 'name' }, tool.name), h('span', { class: 'soft' }, tool.what))),
    h('span', { class: 'last' }, tiny(strip), h('span', { class: 'soft small' }, last)),
  ];
}

const isDark = () => (document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';

function themeButton() {
  const button = h('button', { type: 'button', class: 'theme', onclick: toggle });
  const label = () => { button.textContent = isDark() ? 'Use light colours' : 'Use dark colours'; };
  function toggle() {
    const theme = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    store.saveTheme(theme);
    bridge.setTheme(theme);
    label();
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', label);
  label();
  return button;
}

function markBusy() {
  for (const button of nav.querySelectorAll('button[data-page]')) {
    button.querySelector('.busy')?.remove();
    if (button.getAttribute('data-page') === session.running) button.append(h('span', { class: 'busy', role: 'img', 'aria-label': 'running' }));
  }
}

/** @type {import('./bridge.js').Tool | null} */
let only = null;
let windows = false;

async function begin() {
  ({ only, windows } = await bridge.init());
  if (only) {
    // A window for a single tool has nothing to choose.
    document.body.classList.add('single');
    nav.append(h('span', { class: 'brand' }, only), themeButton());
  } else {
    nav.append(
      h('button', { type: 'button', class: 'brand', 'data-page': 'home', onclick: () => open('home') }, 'benchrack'),
      ...PAGES.map((page) => h('button', { type: 'button', 'data-page': page.id, onclick: () => open(page.id) }, icon(page.icon, 20), h('span', {}, page.name))),
      h('span', { class: 'planned' }, icon(PLANNED.icon, 20), h('span', {}, PLANNED.name)),
      themeButton());
  }
  if (document.documentElement.dataset.theme) bridge.setTheme(isDark() ? 'dark' : 'light');
  open(only ?? 'home', false);
  await bridge.watchDrops(({ kind, paths, x, y }) => {
    const hit = document.elementFromPoint(x, y);
    for (const [area, take] of targets) {
      const on = (kind === 'enter' || kind === 'over' || kind === 'drop') && hit !== null && area.contains(hit);
      area.classList.toggle('over', on && kind !== 'drop');
      if (on && kind === 'drop') take(paths);
    }
  });
  await document.fonts.ready;
  await bridge.ready(problems);
}

begin();
