import { h, svg } from '../dom.js';
import { capital, plural } from '../format.js';
import { copyButton, headline, more, textField } from '../parts.js';
import { checks } from '../run.js';
import { kindOf } from '../strip.js';

/**
 * @typedef {{ summary: string, details: string[], reproduce: string, folder?: string }} Finding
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
        finding.folder && h('button', { type: 'button', class: 'quiet', onclick: () => bridge.openFolder(finding.folder ?? '') }, 'Open failure folder')),
    ]));
}

export const crashdummy = {
  id: /** @type {const} */ ('crashdummy'),
  name: 'crashdummy',
  what: 'Kills a program halfway and checks what it leaves behind.',
  icon: 'M10 2A8 8 0 1 1 9.99 2ZM10 2V18M2 10H18',
  start: 'Start crash test',
  defaults: { command: '', folder: '' },
  live: checks,

  /** @param {import('../page.js').Context} ctx */
  fields({ values, save, bridge }) {
    return [
      h('div', { class: 'fields' },
        textField({ label: 'Command', name: 'command', value: values.command ?? '', placeholder: 'python convert.py', onInput: (v) => save({ command: v }) }),
        textField({
          label: 'Folder to run in', name: 'folder', value: values.folder ?? '', placeholder: 'The folder of your project',
          onInput: (v) => save({ folder: v }), onBrowse: () => bridge.choose('folder'), browseLabel: 'Browse for the folder to run in',
        })),
      h('p', { class: 'soft small' },
        'The command runs about 100 times in copies of the folder and gets killed on purpose. What it does outside of the folder, for example to a database, is real.'),
    ];
  },

  /** @param {Record<string, string>} values */
  request: (values) => ({ command: values.command, folder: values.folder }),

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
        h('div', {},
          skipped.length > 0 && more(skipped.length === 1 ? 'Show the check that was skipped' : `Show the ${skipped.length} checks that were skipped`,
            skipped.map((check) => `${check.title}: ${check.summary}`)),
          passed.length > 0 && more(passed.length === 1 ? 'Show the check that passed' : `Show the ${passed.length} checks that passed`,
            passed.map((check) => h('span', { title: check.summary }, check.title)), { two: true })),
      ],
    };
  },
};
