import { h } from '../dom.js';
import { ago, capital, change, count, plural, size } from '../format.js';
import { headline, more, textField } from '../parts.js';
import { files } from '../run.js';

/**
 * @typedef {{ created: string, allocated_bytes: number, files: number, disk_free_bytes: number | null }} Moment
 * @typedef {{ path: string, node: string, change: string, scope: string, delta_bytes: number, before_bytes: number, after_bytes: number,
 *   likely_moved_from?: string, likely_cause?: string, likely_cause_hint?: string }} Row
 * @typedef {{ root: string, from: Moment, to: Moment, net_bytes: number, changes: Row[], uncertain: Row[], elsewhere_bytes: number,
 *   complete: boolean, skipped: { path: string, reason: string }[] }} Report
 */

/** @param {string} root @param {string} path */
export function below(root, path) {
  const base = root.replace(/[\\/]+$/, '');
  const rest = path.startsWith(base) ? path.slice(base.length) : null;
  if (rest === '' || path === root) return 'This folder itself';
  return rest !== null && /^[\\/]/.test(rest) ? rest.slice(1) : path;
}

/** @param {string} root @param {Row} row @param {boolean} first */
export function reason(root, row, first) {
  const parts = [];
  if (row.likely_moved_from !== undefined) parts.push(`likely moved from ${below(root, row.likely_moved_from)}`);
  else if (!first) {
    if (row.change === 'vanished') parts.push('deleted');
    else if (row.change === 'appeared') parts.push('new');
    else parts.push(`${size(row.before_bytes)} before, ${size(row.after_bytes)} now`);
  }
  if (row.scope === 'rest') parts.push('without the folders listed separately');
  if (row.likely_cause !== undefined) parts.push(`likely ${row.likely_cause}`);
  return capital(parts.join(', '));
}

/** The first run has nothing to compare with. @param {Report} report */
const isFirst = (report) => report.from.created === report.to.created && report.from.files === 0;

/** @param {Report} report */
export function title(report) {
  if (isFirst(report)) return 'First snapshot stored';
  const before = ago(report.from.created, report.to.created);
  if (report.net_bytes === 0) return `The same size as ${before}`;
  return `${size(report.net_bytes)} ${report.net_bytes > 0 ? 'more' : 'less'} than ${before}`;
}

/** @param {Report} report @param {Row[]} rows */
function list(report, rows) {
  const first = isFirst(report);
  const most = Math.max(0, ...rows.map((row) => row.delta_bytes));
  const least = Math.max(0, ...rows.map((row) => -row.delta_bytes));
  const left = most + least > 0 ? (least / (most + least)) * 100 : 50;
  const part = (/** @type {number} */ value, /** @type {number} */ of) => `${of > 0 ? (value / of) * 100 : 0}%`;
  return h('ul', { class: 'growth' }, rows.map((row) => {
    const delta = row.delta_bytes;
    const bar = h('i');
    bar.style.width = delta < 0 ? part(-delta, least) : part(delta, most);
    const less = h('span', { class: 'less' }, delta < 0 && bar);
    less.style.flex = `0 0 ${left}%`;
    const tone = first || delta === 0 ? '' : delta > 0 ? 'bad' : 'good';
    return h('li', { title: row.likely_cause_hint },
      h('span', { class: `size ${tone}` }, first ? size(delta) : change(delta)),
      h('span', { class: `bars ${first ? 'plain' : ''}`, 'aria-hidden': 'true' }, less, h('span', { class: 'more' }, delta > 0 && bar)),
      h('span', { class: 'where' },
        h('span', {}, below(report.root, row.path)),
        h('span', { class: 'soft small' }, reason(report.root, row, first))));
  }));
}

export const whatgrew = {
  id: /** @type {const} */ ('whatgrew'),
  name: 'whatgrew',
  what: 'Names the folder that filled your disk.',
  icon: 'M3 18V12H7V18M8 18V8H12V18M13 18V2H17V18',
  start: 'Scan and compare',
  defaults: { folder: '', since: 'last' },
  live: files,

  /** @param {import('../page.js').Context} ctx */
  fields({ values, save, bridge }) {
    const since = h('select', { id: 'field-since', name: 'since', onchange: () => save({ since: since.value }) },
      [['last', 'Last scan'], ['day', 'Yesterday'], ['week', '7 days ago'], ['first', 'First snapshot']].map(([value, text]) =>
        h('option', { value, selected: values.since === value }, text)));
    return [
      h('div', { class: 'fields' },
        textField({
          label: 'Folder or drive', name: 'folder', value: values.folder ?? '', placeholder: 'The folder to watch',
          onInput: (v) => save({ folder: v }), onBrowse: () => bridge.choose('folder'), browseLabel: 'Browse for the folder or drive',
        }),
        h('div', { class: 'field narrow' }, h('label', { for: 'field-since' }, 'Compare with'), since)),
      h('p', { class: 'soft small' }, 'Nothing is deleted or changed. Each scan stores a snapshot, and the one closest to the chosen time is compared.'),
    ];
  },

  /** @param {Record<string, string>} values */
  request: (values) => ({ folder: values.folder, since: values.since }),

  /** @param {Report} report */
  result(report) {
    const { from, to } = report;
    const first = isFirst(report);
    const rows = report.changes.slice();
    const free = to.disk_free_bytes === null ? '' : `, ${size(to.disk_free_bytes)} free`;
    const most = Math.max(1, ...rows.map((row) => Math.abs(row.delta_bytes)));
    return {
      summary: first ? `${report.root}: first snapshot, ${size(to.allocated_bytes)}` : `${report.root}: ${title(report)}`,
      strip: rows.filter((row) => row.delta_bytes !== 0).map((row) => ({
        name: `${below(report.root, row.path)}: ${change(row.delta_bytes)}`,
        kind: /** @type {import('../strip.js').Kind} */ (first ? 'seen' : row.delta_bytes > 0 ? 'bad' : 'good'),
        weight: Math.max(Math.abs(row.delta_bytes) / most, 0.04) * 14,
      })),
      view: [
        h('div', { class: 'bar' }, headline(title(report)),
          h('span', { class: 'soft' }, first
            ? `${size(to.allocated_bytes)} in ${count(to.files)} files${free}`
            : `${size(from.allocated_bytes)} then, ${size(to.allocated_bytes)} now${free}`)),
        first && h('p', {}, 'Scan again later to see what grew. Until then, this is what takes up the space.'),
        rows.length > 0 ? list(report, rows) : h('p', { class: 'soft' }, first ? 'The folder is small: nothing in it takes up more than 1 MiB.' : 'No single folder or file changed by more than 1 MiB.'),
        !first && report.elsewhere_bytes !== 0 && h('p', { class: 'soft' }, `${change(report.elsewhere_bytes)} in smaller changes that are not listed.`),
        h('div', {},
          report.uncertain.length > 0 && more(`Show ${plural(report.uncertain.length, 'folder')} that only one of the scans could read`,
            report.uncertain.map((row) => `${below(report.root, row.path)}: ${change(row.delta_bytes)}`)),
          report.skipped.length > 0 && more(`Show ${plural(report.skipped.length, 'folder')} that could not be read`,
            report.skipped.slice(0, 500).map((entry) => `${below(report.root, entry.path)}: ${entry.reason}`))),
      ],
    };
  },
};
