import { h, svg } from '../dom.js';
import { capital, plural } from '../format.js';
import { copyButton, headline, more, segments, textField } from '../parts.js';
import { checks } from '../run.js';
import { kindOf } from '../strip.js';

/**
 * @typedef {{ summary: string, details: string[], reproduce: string, folder?: string | null }} Finding
 * @typedef {{ id: string, title: string, severity: string, verdict: string, summary: string, findings: Finding[] }} Check
 * @typedef {{ stars: number, capped: boolean, passed: number, warned: number, failed: number, skipped: number }} Rating
 * @typedef {{ command: string[], baseline: { problem: string | null }, rating: Rating | null, checks: Check[],
 *   notes: string[], runs: number }} Report
 */

/** A failed critical check limits the rating to this. */
const CAP = 3;

/** @param {Rating} rating */
export function counts(rating) {
  return [
    rating.failed > 0 && `${plural(rating.failed, 'check')} failed`,
    rating.warned > 0 && plural(rating.warned, 'warning'),
    `${rating.passed} passed`,
    rating.skipped > 0 && `${rating.skipped} skipped`,
  ].filter(Boolean).join(', ');
}

/** @param {number} stars */
function marks(stars) {
  const word = `${stars} of 5 stars`;
  return h('span', { role: 'img', 'aria-label': word, class: 'stars' }, [1, 2, 3, 4, 5].map((n) => {
    const full = stars >= n;
    const half = !full && stars >= n - 0.5;
    return svg('svg', { width: 34, height: 34, viewBox: '-10 -10 20 20', 'aria-hidden': 'true' },
      svg('circle', { r: 8.6, fill: full ? 'var(--go)' : 'none', stroke: full || half ? 'var(--ink)' : 'var(--edge)', 'stroke-width': 1.4 }),
      half && svg('path', { d: 'M0 -8.6A8.6 8.6 0 0 0 0 8.6Z', fill: 'var(--go)' }),
      full && svg('path', { d: 'M0 0V-8.6A8.6 8.6 0 0 1 8.6 0Z', fill: 'var(--go-ink)' }),
      (full || half) && svg('path', { d: 'M0 0V8.6A8.6 8.6 0 0 1 -8.6 0Z', fill: 'var(--go-ink)' }));
  }));
}

/** @param {string} folder @param {import('../bridge.js').Bridge} bridge */
function folderButton(folder, bridge) {
  const answer = h('span', { role: 'status', class: 'soft' });
  const open = async () => {
    answer.textContent = '';
    try {
      await bridge.openFolder(folder);
    } catch (error) {
      answer.textContent = String(error);
    }
  };
  return [h('button', { type: 'button', class: 'quiet', onclick: open }, 'Open failure folder'), answer];
}

/** @param {Check} check @param {import('../bridge.js').Bridge} bridge */
function problem(check, bridge) {
  const failed = check.verdict === 'fail';
  const findings = check.findings.length > 0 ? check.findings : [{ summary: check.summary, details: [], reproduce: '' }];
  return h('section', { class: 'card' },
    h('div', { class: 'title' },
      h('h2', {}, check.title),
      h('span', { class: `level ${failed ? 'bad' : 'mid'}` }, failed ? capital(check.severity) : 'Warning')),
    findings.flatMap((finding) => [
      h('p', {}, `${capital(finding.summary)}.`),
      finding.details.length > 0 && h('ul', { class: 'lines' }, finding.details.map((line) => h('li', {}, line))),
      finding.reproduce && h('code', { class: 'command' }, finding.reproduce),
      h('div', { class: 'bar' },
        finding.reproduce && copyButton(finding.reproduce),
        finding.folder && folderButton(finding.folder, bridge)),
    ]));
}

/** How an app can show that it has started. Only Windows tells benchrack about windows. */
const READY = {
  window: { text: 'Its window opens', label: 'Text in the title (optional)', hint: '' },
  port: { text: 'It answers on a port', label: 'Port', hint: '8080' },
  text: { text: 'It prints a text', label: 'Text', hint: 'listening' },
  file: { text: 'It writes a file', label: 'File', hint: '~/app/state' },
};
const COMMAND_NOTE = 'The command runs about 100 times in copies of the folder and gets killed on purpose. What it does outside of the folder, for example to a database, is real.';
const APP_NOTE = 'The app starts with settings of its own: none, or a copy. Your real settings stay untouched. What it does over the network is real.';

/** @param {Record<string, string>} values */
export function ready({ ready: kind = '', readyText = '' }) {
  const text = readyText.trim();
  return kind === 'window' && text === '' ? 'window' : `${kind}:${text}`;
}

/** @param {HTMLElement} field */
const input = (field) => /** @type {HTMLInputElement} */ (field.querySelector('input'));
/** @param {HTMLElement} field */
const label = (field) => /** @type {HTMLElement} */ (field.querySelector('label'));

export const crashdummy = {
  id: /** @type {const} */ ('crashdummy'),
  name: 'crashdummy',
  what: 'Kills a program halfway and checks what it leaves behind.',
  icon: 'M10 2A8 8 0 1 1 9.99 2ZM10 2V18M2 10H18',
  start: 'Start crash test',
  defaults: { command: '', folder: '', mode: 'command', ready: '', readyText: '', data: '' },
  live: checks,

  /** @param {import('../page.js').Context} ctx */
  fields({ values, save, bridge, windows, watch }) {
    const kinds = /** @type {(keyof typeof READY)[]} */ (Object.keys(READY)).filter((kind) => windows || kind !== 'window');
    let kind = kinds.find((known) => known === values.ready) ?? kinds[0] ?? 'port';
    let app = values.mode === 'app';
    let able = false;
    let copies = false;
    save({ ready: kind });

    const command = textField({ label: 'Command', name: 'command', value: values.command ?? '', onInput: (v) => save({ command: v }) });
    const program = h('button', {
      type: 'button', 'aria-label': 'Browse for the program of the app',
      onclick: async () => {
        const path = await bridge.choose('file');
        if (path === null) return;
        input(command).value = path;
        save({ command: path });
      },
    }, 'Browse');
    command.querySelector('.box')?.append(program);
    const folder = textField({
      label: 'Folder to run in', name: 'folder', value: values.folder ?? '',
      onInput: (v) => save({ folder: v }), onBrowse: () => bridge.choose('folder'), browseLabel: 'Browse for the folder to run in',
    });
    const mode = segments('What to test', [['command', 'Command'], ['app', 'App that stays open']], app ? 'app' : 'command', (chosen) => {
      app = chosen === 'app';
      save({ mode: chosen });
      show();
    });
    const select = h('select', {
      id: 'field-ready', name: 'ready',
      onchange: () => {
        kind = /** @type {keyof typeof READY} */ (select.value);
        detail.value = '';
        save({ ready: kind, readyText: '' });
        show();
      },
    }, kinds.map((id) => h('option', { value: id, selected: id === kind }, READY[id].text)));
    const detailField = textField({ label: 'Port', name: 'readyText', value: values.readyText ?? '', onInput: (v) => save({ readyText: v }) });
    const detail = input(detailField);
    const readiness = h('div', { class: 'fields' },
      h('div', { class: 'field' }, h('label', { for: 'field-ready' }, 'The app has started when'), select), detailField);
    const settings = h('div', { class: 'fields' }, textField({
      label: 'Settings to copy (optional)', name: 'data', value: values.data ?? '', placeholder: 'None, the app starts as if it were new',
      onInput: (v) => save({ data: v }), onBrowse: () => bridge.choose('folder'), browseLabel: 'Browse for the folder with the settings of the app',
    }));
    const note = h('p', { class: 'soft small' });

    const modes = h('div', { class: 'bar' }, mode);

    function show() {
      const on = app && able;
      modes.hidden = !able;
      program.hidden = !on;
      readiness.hidden = !on;
      settings.hidden = !on || !copies;
      label(command).textContent = on ? 'Program' : 'Command';
      input(command).placeholder = on ? 'The app, or a command that starts it' : 'python convert.py';
      label(folder).textContent = on ? 'Folder to run in (optional)' : 'Folder to run in';
      input(folder).placeholder = on ? 'An empty folder' : 'The folder of your project';
      label(detailField).textContent = READY[kind].label;
      detail.placeholder = READY[kind].hint;
      note.textContent = on ? APP_NOTE : COMMAND_NOTE;
    }
    watch((can) => {
      able = can.includes('app');
      copies = can.includes('data');
      show();
    });
    show();
    return [modes, h('div', { class: 'fields' }, command, folder), readiness, settings, note];
  },

  /** @param {Record<string, string>} values @param {import('../bridge.js').Ability[]} can */
  request: (values, can) => ({
    command: values.command, folder: values.folder,
    ...(values.mode === 'app' && can.includes('app') ? { app: true, ready: ready(values), data: can.includes('data') ? values.data ?? '' : '' } : {}),
  }),

  /** @param {Report} report @param {import('../run.js').Live} _live @param {import('../bridge.js').Bridge} bridge */
  result(report, _live, bridge) {
    const { rating } = report;
    const of = (/** @type {string} */ verdict) => report.checks.filter((check) => check.verdict === verdict);
    const [failed, warned, passed, skipped] = [of('fail'), of('warn'), of('pass'), of('skip')];
    const command = report.command.join(' ');
    const why = [report.baseline.problem, ...report.notes].filter((text) => text !== null);
    return {
      summary: rating ? `${command}: ${rating.stars} of 5 stars` : `${command}: not rated`,
      strip: report.checks.map((check) => ({ name: `${check.title}: ${check.summary}`, kind: kindOf(check.verdict) })),
      view: [
        rating
          ? h('div', { class: 'bar' }, marks(rating.stars), headline(`${rating.stars} of 5`), h('span', { class: 'soft' }, counts(rating)))
          : h('section', { class: 'card' }, h('h2', {}, 'Not rated'), why.map((text) => h('p', {}, `${capital(text)}.`))),
        rating?.capped && h('p', { class: 'soft' }, `A failed critical check limits the rating to ${CAP} stars.`),
        rating && report.notes.map((note) => h('p', { class: 'soft' }, `${capital(note)}.`)),
        [...failed, ...warned].map((check) => problem(check, bridge)),
        report.checks.some((check) => check.findings.some((finding) => finding.folder)) && h('p', { class: 'soft small' },
          'A failure folder is made to be passed on. It holds a copy of the tested folder, so look through it first.'),
        h('div', {},
          skipped.length > 0 && more(skipped.length === 1 ? 'Show the check that was skipped' : `Show the ${skipped.length} checks that were skipped`,
            skipped.map((check) => `${check.title}: ${check.summary}`)),
          passed.length > 0 && more(passed.length === 1 ? 'Show the check that passed' : `Show the ${passed.length} checks that passed`,
            passed.map((check) => h('span', { title: check.summary }, check.title)), { two: true })),
      ],
    };
  },
};
