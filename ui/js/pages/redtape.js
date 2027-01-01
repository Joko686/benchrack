import { h } from '../dom.js';
import { capital, plural } from '../format.js';
import { headline, more, textField } from '../parts.js';
import { commands } from '../run.js';

/**
 * @typedef {{ kind: 'readme' | 'printed' | 'same', line: number | null, text: string }} Change
 * @typedef {{ line: number, command: string, status: 'current' | 'outdated' | 'failed', reason: string | null,
 *   changes: Change[], output: string[] }} Command
 * @typedef {{ line: number, file: string, status: 'current' | 'missing' | 'outdated' }} Image
 * @typedef {{ file: string, total: number, outdated: number, failed: number, commands: Command[],
 *   unmarked: { line: number, command: string }[], images: Image[] }} Report
 * @typedef {{ text: string, marked: boolean }} Piece
 * @typedef {{ readme: Piece[][], printed: Piece[][] }} Sides
 */

/** A failed command may have printed a lot. The end says why it failed. */
const MOST_LINES = 20;

/** Words, and everything between them. @param {string} text */
const words = (text) => text.match(/[^\s]+|\s+/g) ?? [];

/**
 * Marks what differs between two lines: the words between the common beginning and end.
 * @param {string} a
 * @param {string} b
 * @returns {[Piece[], Piece[]]}
 */
export function differing(a, b) {
  const [left, right] = [words(a), words(b)];
  const most = Math.min(left.length, right.length);
  let start = 0;
  while (start < most && left[start] === right[start]) start += 1;
  let end = 0;
  while (end < most - start && left.at(-1 - end) === right.at(-1 - end)) end += 1;
  const cut = (/** @type {string[]} */ list) => [
    { text: list.slice(0, start).join(''), marked: false },
    { text: list.slice(start, list.length - end).join(''), marked: true },
    { text: list.slice(list.length - end).join(''), marked: false },
  ].filter((piece) => piece.text !== '');
  return [cut(left), cut(right)];
}

/**
 * Both outputs, with what differs. Lines that take the place of each other are compared
 * word by word.
 * @param {Change[]} changes
 * @returns {Sides}
 */
export function sides(changes) {
  /** @type {Sides} */
  const result = { readme: [], printed: [] };
  const whole = (/** @type {string} */ text) => [{ text, marked: true }];
  for (let i = 0; i < changes.length;) {
    const first = changes[i];
    if (first?.kind === 'same') {
      result.readme.push([{ text: first.text, marked: false }]);
      result.printed.push([{ text: first.text, marked: false }]);
      i += 1;
      continue;
    }
    /** @type {{ readme: string[], printed: string[] }} */
    const block = { readme: [], printed: [] };
    for (let change = changes[i]; change && change.kind !== 'same'; change = changes[i]) {
      block[change.kind === 'readme' ? 'readme' : 'printed'].push(change.text);
      i += 1;
    }
    for (let n = 0; n < Math.max(block.readme.length, block.printed.length); n += 1) {
      const [old, now] = [block.readme[n], block.printed[n]];
      const pair = old !== undefined && now !== undefined ? differing(old, now) : [whole(old ?? ''), whole(now ?? '')];
      if (old !== undefined) result.readme.push(pair[0] ?? []);
      if (now !== undefined) result.printed.push(pair[1] ?? []);
    }
  }
  return result;
}

/** @param {Report} report @param {boolean} updated */
export function title({ total, outdated, failed, images }, updated) {
  if (total === 0) return 'No marked commands';
  const old = images.filter((image) => image.status !== 'current').length;
  const parts = [
    outdated > 0 && `${outdated} of ${plural(total, 'command')} ${outdated === 1 ? 'is' : 'are'} out of date`,
    failed > 0 && (outdated > 0 ? `${failed} failed` : `${failed} of ${plural(total, 'command')} failed`),
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(', ');
  const all = total === 1 ? 'the command matches' : `all ${total} commands match`;
  if (old > 0) return `${capital(all)}, but ${plural(old, 'image')} ${old === 1 ? 'is' : 'are'} out of date`;
  return updated ? `README is up to date, ${all}` : capital(all);
}

/** @param {string} path */
const nameOf = (path) => path.split(/[\\/]/).at(-1) ?? path;

/** @param {string} label @param {Piece[][]} lines @param {'mark' | 'strong'} tag */
function side(label, lines, tag) {
  return h('div', {}, h('span', { class: 'soft' }, label),
    h('code', { class: 'source' }, lines.length === 0 ? h('span', { class: 'soft' }, 'Nothing')
      : lines.flatMap((line, i) => [i > 0 && '\n', ...line.map((piece) => (piece.marked ? h(tag, {}, piece.text) : piece.text))])));
}

/** @param {Report} report @param {Command} command */
function card(report, command) {
  const heading = h('h2', { class: 'file', title: report.file }, `${nameOf(report.file)}, line ${command.line}: `, h('span', { class: 'mono' }, command.command));
  if (command.status === 'failed') {
    const last = command.output.slice(-MOST_LINES);
    return h('section', { class: 'card' }, heading, h('p', { class: 'bad' }, `${capital(command.reason ?? 'the command failed')}.`),
      last.length > 0 && h('code', { class: 'command' }, last.join('\n')));
  }
  const { readme, printed } = sides(command.changes);
  return h('section', { class: 'card' }, heading,
    h('div', { class: 'sides' }, side('The README says', readme, 'mark'), side('The command prints', printed, 'strong')),
    // The report has these lines only as they were printed, also those behind a `...`.
    command.changes.some((change) => change.kind === 'same')
      && h('p', { class: 'soft small' }, 'Unmarked lines match. What the README leaves out with ... or ignores is shown as printed.'));
}

/**
 * The lines with a `...` that an update could not keep: too much changed around them.
 * Versions before 0.1.2 would replace them with the full output.
 * @param {Command[]} commands
 * @returns {(number | null)[]}
 */
export const unclear = (commands) => commands.flatMap(({ changes }) =>
  changes.filter((change) => change.kind === 'readme' && change.text.trimEnd() === '...').map((change) => change.line));

/** @param {Report} report @param {import('../session.js').Turn} turn */
function update({ failed, outdated, images, commands }, { again }) {
  const old = images.filter((image) => image.status !== 'current').length;
  if (outdated + old === 0) return null;
  if (failed > 0) return h('p', { class: 'soft' }, 'The README can be updated when no command fails any more.');
  const dots = unclear(commands);
  if (dots.length > 0) {
    return h('p', { class: 'soft' }, `It is not clear which lines the ... in line ${dots.join(', ')} ${dots.length === 1 ? 'stands' : 'stand'} for now. `
      + 'Change that part of the README by hand, then check it again.');
  }
  const what = [outdated > 0 && 'the new output', old > 0 && plural(old, 'image')].filter(Boolean).join(' and ');
  const added = old > 0 ? ' An image that the README does not show yet is added to it.' : '';
  return h('div', { class: 'bar' },
    h('button', { type: 'button', class: 'go', onclick: () => again({ update: true }) }, 'Update README'),
    h('span', { class: 'soft' }, `Runs the commands, writes ${what}, and runs them once more to check.${added}`));
}

const KIND = { current: /** @type {const} */ ('good'), outdated: /** @type {const} */ ('bad'), failed: /** @type {const} */ ('bad') };
const STATUS = { current: 'matches', outdated: 'out of date', failed: 'failed' };

export const redtape = {
  id: /** @type {const} */ ('redtape'),
  name: 'redtape',
  what: 'Runs the commands in your README and checks that the output still matches.',
  icon: 'M4 2H16V18H4ZM7 6H13M7 10L9 12L13 8',
  start: 'Check README',
  defaults: { file: '', path: '' },
  live: commands,
  needs: 'There is no released program for Macs with an Intel processor. The one for Linux needs glibc 2.38 or newer, as in Ubuntu 24.04.',
  /** @param {any} request */
  unfinished: (request) => (request.update ? 'The README may already be updated. Check it again to see.' : ''),

  /** @param {import('../page.js').Context} ctx */
  fields({ values, save, bridge, onDrop }) {
    const file = textField({
      label: 'README', name: 'file', value: values.file ?? '', placeholder: 'Drop or choose a file',
      onInput: (v) => save({ file: v }), onBrowse: () => bridge.choose('file'), browseLabel: 'Browse for the README',
    });
    const path = textField({
      label: 'Folder of a fresh build (optional)', name: 'path', value: values.path ?? '', placeholder: 'Searched before the PATH',
      onInput: (v) => save({ path: v }), onBrowse: () => bridge.choose('folder'), browseLabel: 'Browse for the folder of a fresh build',
    });
    for (const [field, name] of /** @type {const} */ ([[file, 'file'], [path, 'path']])) {
      onDrop(field, ([dropped]) => {
        const input = field.querySelector('input');
        if (dropped === undefined || !input) return;
        input.value = dropped;
        save({ [name]: dropped });
      });
    }
    return [
      h('div', { class: 'fields' }, file, path),
      h('p', { class: 'soft small' }, 'Only commands below the comment ', h('code', {}, '<!-- redtape -->'),
        ' run, each block in a folder of its own. What they do outside of it is real, so only check a README that you trust.'),
    ];
  },

  /** @param {Record<string, string>} values */
  request: (values) => ({ file: values.file, path: values.path }),

  /** @param {Report} report @param {import('../run.js').Live} _ @param {import('../bridge.js').Bridge} __ @param {import('../session.js').Turn} turn */
  result(report, _, __, turn) {
    const said = title(report, turn.request.update === true);
    const wrong = report.commands.filter((command) => command.status !== 'current');
    const right = report.commands.filter((command) => command.status === 'current');
    const old = report.images.filter((image) => image.status !== 'current');
    const at = (/** @type {{ line: number, command: string }} */ { line, command }) => h('span', {}, `Line ${line}: `, h('span', { class: 'mono small' }, command));
    return {
      summary: `${nameOf(report.file)}: ${said}`,
      strip: report.commands.map(({ command, status }) => ({ name: `${command}: ${STATUS[status]}`, kind: KIND[status] })),
      view: [
        h('div', { class: 'bar' }, headline(said)),
        report.total === 0 && h('p', {}, 'Put the comment ', h('code', {}, '<!-- redtape -->'), ' on the line above a code block. Every line in it that starts with ',
          h('code', {}, '$ '), 'is a command, and the lines below are what it should print.'),
        update(report, turn),
        wrong.map((command) => card(report, command)),
        h('div', {},
          old.length > 0 && more(`Show ${old.length === 1 ? 'the image that is' : `the ${old.length} images that are`} out of date`,
            old.map((image) => `${image.file}: ${image.status === 'missing' ? 'does not exist' : 'shows something else'}`)),
          right.length > 0 && more(`Show ${right.length === 1 ? 'the command that matches' : `the ${right.length} commands that match`}`, right.map(at)),
          report.unmarked.length > 0 && more(`Show ${plural(report.unmarked.length, 'command')} without the comment, which did not run`, report.unmarked.map(at))),
      ],
    };
  },
};
