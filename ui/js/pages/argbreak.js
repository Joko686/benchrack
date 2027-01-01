import { h } from '../dom.js';
import { capital, plural } from '../format.js';
import { headline, more, segments } from '../parts.js';
import { pages } from '../run.js';

/**
 * @typedef {'breaking' | 'risky' | 'compatible'} Severity
 * @typedef {{ severity: Severity, command: string, subject: string, message: string, before?: string, after?: string,
 *   replacement?: string, uncertain?: boolean, probe?: { answer: string, command?: string, detail?: string } }} Finding
 * @typedef {{ name: string, version?: string, commands: number, lines: { uncertain: number }, doubts?: unknown[] }} Side
 * @typedef {{ file: string, line: number, column: number, width: number, text: string, finding: Finding }} Hit
 * @typedef {{ files: number, calls: number, hits: Hit[], unresolved: { file: string, line: number, text: string, reason: string }[] }} Scan
 * @typedef {{ old: Side, new: Side, findings: Finding[], semver: { suggested: string, actual?: string }, scan?: Scan | null }} Report
 * @typedef {{ file: string, line: number, text: string, hits: Hit[] }} Line
 */

/** @type {Severity[]} */
const SEVERITIES = ['breaking', 'risky', 'compatible'];
/** @type {Record<Severity, import('../strip.js').Kind>} */
const KIND = { breaking: 'bad', risky: 'warn', compatible: 'good' };

/** @param {Side} side */
const label = (side) => [side.name, side.version].filter(Boolean).join(' ');

/** @param {string[]} parts */
const joined = (...parts) => parts.filter(Boolean).join(' ');

/**
 * The hits of one severity, put together by line.
 * @param {Hit[]} hits
 * @param {Severity} severity
 */
export function lines(hits, severity) {
  /** @type {Map<string, Line>} */
  const found = new Map();
  for (const hit of hits) {
    if (hit.finding.severity !== severity) continue;
    const key = JSON.stringify([hit.file, hit.line]);
    const line = found.get(key) ?? { file: hit.file, line: hit.line, text: hit.text, hits: [] };
    line.hits.push(hit);
    found.set(key, line);
  }
  return [...found.values()];
}

/**
 * How files are called on the page: without the folder that all of them share. The
 * tool names them as they were given to it, and here that is a full path.
 * @param {string[]} files
 * @returns {(file: string) => string}
 */
export function shortener(files) {
  if (!files.every((file) => /^([A-Za-z]:)?[\\/]/.test(file))) return (file) => file;
  const split = files.map((file) => file.split(/[\\/]/).slice(0, -1));
  let shared = split[0]?.length ?? 0;
  for (const folders of split) {
    const differs = folders.findIndex((folder, i) => folder !== split[0]?.[i]);
    shared = Math.min(shared, differs < 0 ? folders.length : differs);
  }
  return (file) => file.split(/[\\/]/).slice(shared).join('/');
}

/**
 * Cuts a line into plain and marked pieces. Columns count characters, not UTF-16 units.
 * @param {Line} line
 * @returns {{ text: string, marked: boolean }[]}
 */
export function pieces(line) {
  const chars = Array.from(line.text);
  const marked = chars.map(() => false);
  for (const { column, width } of line.hits) marked.fill(true, Math.max(column - 1, 0), Math.max(column - 1 + width, 0));
  /** @type {{ text: string, marked: boolean }[]} */
  const result = [];
  chars.forEach((char, i) => {
    const piece = result.at(-1);
    const on = marked[i] ?? false;
    if (piece && piece.marked === on) piece.text += char;
    else result.push({ text: char, marked: on });
  });
  // The indentation says nothing here.
  const first = result[0];
  if (first && !first.marked) first.text = first.text.trimStart();
  return result.filter((piece) => piece.text !== '');
}

/** @param {Finding} finding */
function explain(finding) {
  return h('div', {},
    h('div', {}, emphasised(finding)),
    finding.replacement && !finding.message.includes(finding.replacement) && h('div', {}, 'Use ', h('strong', {}, finding.replacement), ' instead.'),
    finding.uncertain && h('div', { class: 'soft' }, 'Not certain: a part of the help text could not be read.'),
    finding.probe && !(finding.probe.answer === 'accepted' && finding.message.includes('still accepted')) && h('div', { class: 'soft', title: finding.probe.command }, tried(finding.probe)));
}

const ANSWERS = new Map([
  ['accepted', 'Tried with the new version: still accepted'],
  ['rejected', 'Tried with the new version: rejected'],
  ['unclear', 'Tried with the new version, without a clear answer'],
  ['not-tried', 'Found in the help text, not tried'],
]);

/** What came out when the option was tried. @param {NonNullable<Finding['probe']>} probe */
function tried({ answer, detail }) {
  const text = ANSWERS.get(answer) ?? 'Found in the help text';
  return detail ? `${text} (${detail}).` : `${text}.`;
}

/** The message with the changed word in bold. @param {Finding} finding */
function emphasised({ message, subject }) {
  const at = subject ? message.indexOf(subject) : -1;
  if (at < 0) return [`${capital(message)}.`];
  return [message.slice(0, at), h('strong', {}, subject), `${message.slice(at + subject.length)}.`];
}

/** @param {Finding[]} findings @param {Hit[]} hits */
function unused(findings, hits) {
  const used = new Set(hits.map((hit) => JSON.stringify(hit.finding)));
  return findings.filter((finding) => !used.has(JSON.stringify(finding)));
}

/** @param {string} program @param {Finding} finding */
const listed = (program, finding) => h('span', {}, h('span', { class: 'mono small' }, joined(program, finding.command)), ': ', emphasised(finding));

/** @param {Report} report */
const files = ({ scan }) => [...scan?.hits ?? [], ...scan?.unresolved ?? []].map((line) => line.file);

/** @param {Report} report @param {Severity} severity */
function body(report, severity) {
  const findings = report.findings.filter((finding) => finding.severity === severity);
  const hits = report.scan?.hits ?? [];
  const rest = unused(findings, hits);
  const program = report.new.name;
  const short = shortener(files(report));
  if (findings.length === 0) return [h('p', { class: 'soft' }, severity === 'risky' ? 'Nothing changed that could alter a result.' : `No ${severity} changes.`)];
  if (severity === 'compatible') {
    return [
      h('p', { class: 'soft' }, findings.length === 1 ? 'One change only adds something. Existing calls keep working.' : `${findings.length} changes only add something. Existing calls keep working with all of them.`),
      more('Show them', findings.map((finding) => listed(program, finding))),
    ];
  }
  const cards = lines(hits, severity).map((line) => h('section', { class: 'card' },
    h('h2', { class: 'file', title: line.file }, `${short(line.file)}, line ${line.line}`),
    h('code', { class: 'source' }, pieces(line).map((piece) => (piece.marked ? h('mark', { class: severity === 'risky' && 'mid' }, piece.text) : piece.text))),
    h('div', { class: 'pairs' }, line.hits.map((hit) => explain(hit.finding)))));
  if (rest.length === 0) return cards;
  const title = report.scan
    ? `${rest.length === 1 ? 'One more change' : `${rest.length} more changes`} that none of your scripts use`
    : 'What changed';
  return [...cards, more(title, rest.map((finding) => listed(program, finding)), { open: !report.scan || cards.length === 0 })];
}

/** @param {Report} report */
function title(report) {
  const of = (/** @type {Severity} */ severity) => report.findings.filter((finding) => finding.severity === severity).length;
  if (report.scan) {
    const broken = lines(report.scan.hits, 'breaking').length;
    if (broken > 0) return `${broken} of your lines ${broken === 1 ? 'breaks' : 'break'}`;
    return 'None of your lines break';
  }
  const breaking = of('breaking');
  return breaking > 0 ? plural(breaking, 'breaking change') : 'No breaking changes';
}

/**
 * One bar per command, coloured by its worst change.
 * @param {Report} report
 * @param {import('../run.js').Live} live
 * @returns {import('../strip.js').Segment[]}
 */
export function strip(report, live) {
  const program = report.new.name;
  /** @type {Map<string, Finding[]>} */
  const commands = new Map();
  for (const segment of live.segments) if (segment.name) commands.set(segment.name, []);
  for (const finding of report.findings) {
    const name = joined(program, finding.command);
    commands.set(name, [...(commands.get(name) ?? []), finding]);
  }
  /** @type {import('../strip.js').Segment[]} */
  const bars = [...commands].map(([name, findings]) => {
    const worst = SEVERITIES.find((severity) => findings.some((finding) => finding.severity === severity));
    return { name: findings.length > 0 ? `${name}: ${plural(findings.length, 'change')}` : `${name}: no change`, kind: worst ? KIND[worst] : 'good' };
  });
  // Without progress lines the names of the unchanged commands are not known.
  while (bars.length < Math.min(Math.max(report.new.commands, report.old.commands), 1000)) bars.push({ name: 'No change', kind: 'good' });
  return bars;
}

export const argbreak = {
  id: /** @type {const} */ ('argbreak'),
  name: 'argbreak',
  what: 'Shows which of your script lines break after an update.',
  icon: 'M2 6H8M12 6H18M2 14H18M8 3L6.5 9M13.5 3L12 9',
  start: 'Compare versions',
  defaults: { old: '', new: '', scripts: '', name: '', probe: '' },
  live: pages,

  /** @param {import('../page.js').Context} ctx */
  fields({ values, save, bridge, onDrop, watch }) {
    /** @param {'old' | 'new' | 'scripts'} name @param {string} text @param {string} hint @param {'file' | 'folder'} what */
    const tile = (name, text, hint, what) => {
      const input = h('input', {
        id: `field-${name}`, name, value: values[name] ?? '', placeholder: hint, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off',
        oninput: () => set(input.value), onblur: () => end(),
      });
      // The end of a long path says more than its beginning.
      const end = () => requestAnimationFrame(() => {
        if (document.activeElement !== input) input.scrollLeft = input.scrollWidth;
      });
      const set = (/** @type {string} */ value) => {
        if (input.value !== value) input.value = value;
        end();
        input.title = value;
        save({ [name]: value });
      };
      input.title = input.value;
      end();
      const element = h('div', { class: 'tile' },
        h('label', { for: input.id }, text),
        h('div', {}, input, h('button', {
          type: 'button', 'aria-label': `Browse: ${text}`,
          onclick: async () => {
            const path = await bridge.choose(what);
            if (path !== null) set(path);
          },
        }, 'Browse')));
      // A path with blanks is one path: argbreak looks for a file of that name first.
      onDrop(element, (paths) => { if (paths[0] !== undefined) set(paths[0]); });
      return element;
    };
    const name = h('input', {
      id: 'field-name', name: 'name', value: values.name ?? '', placeholder: 'as the file is called', spellcheck: 'false', autocomplete: 'off',
      oninput: () => save({ name: name.value }),
    });
    const extra = h('span', {}, ' The new version is also started with the options that seem gone, always together with --help.');
    const box = h('input', { type: 'checkbox', name: 'probe', onchange: () => { save({ probe: box.checked ? 'yes' : '' }); show(); } });
    box.checked = values.probe === 'yes';
    const probe = h('label', { class: 'choice', hidden: true }, box, 'Try suspicious options for real, in an empty folder');
    const show = () => { extra.hidden = probe.hidden || !box.checked; };
    watch((can) => {
      probe.hidden = !can.includes('probe');
      show();
    });
    show();
    return [
      h('div', { class: 'fields' },
        tile('old', 'Old version', 'Drop a program', 'file'),
        tile('new', 'New version', 'Drop a program', 'file'),
        tile('scripts', 'Your scripts (optional)', 'Drop a folder', 'folder')),
      h('div', { class: 'fields' },
        h('div', { class: 'field' }, h('label', { for: 'field-name' }, 'Name of the program in your scripts'), h('div', { class: 'box' }, name))),
      probe,
      h('p', { class: 'soft small' },
        'Both programs are started with --help, in an empty folder. Only compare programs you trust. Instead of a program you can type a command such as python -m pip, or choose a snapshot of argbreak.', extra),
    ];
  },

  /** @param {Record<string, string>} values @param {import('../bridge.js').Ability[]} can */
  request: (values, can) => ({ probe: values.probe === 'yes' && can.includes('probe'), old: values.old, new: values.new, scripts: values.scripts?.trim() ? [values.scripts.trim()] : [], name: values.name ?? '' }),

  /** @param {Report} report @param {import('../run.js').Live} live */
  result(report, live) {
    const number = (/** @type {Severity} */ severity) => report.findings.filter((finding) => finding.severity === severity).length;
    const shown = h('div', { class: 'page' });
    const show = (/** @type {Severity} */ severity) => shown.replaceChildren(...body(report, severity));
    // Opens with what matters most.
    const first = SEVERITIES.find((severity) => number(severity) > 0) ?? 'breaking';
    show(first);
    const unresolved = report.scan?.unresolved ?? [];
    const short = shortener(files(report));
    const unread = report.old.lines.uncertain + report.new.lines.uncertain;
    const same = label(report.old) === label(report.new);
    return {
      summary: `${same ? report.new.name : `${label(report.old)} to ${label(report.new)}`}: ${title(report).toLowerCase()}`,
      strip: strip(report, live),
      view: [
        h('div', { class: 'bar apart' }, headline(title(report)),
          segments('Filter', SEVERITIES.map((severity) => /** @type {[Severity, string]} */ ([severity, `${capital(severity)}, ${number(severity)}`])), first, show)),
        report.scan && h('p', { class: 'soft' }, `${plural(report.scan.calls, 'call')} in ${plural(report.scan.files, 'file')}.`),
        shown,
        h('div', {},
          unresolved.length > 0 && more(`Show ${plural(unresolved.length, 'line')} that could not be checked`,
            unresolved.map((line) => h('span', { title: line.file }, `${short(line.file)}, line ${line.line}: `, h('span', { class: 'mono small' }, line.text.trim()), ` (${line.reason})`))),
          unread > 0 && h('p', { class: 'soft small' }, `${plural(unread, 'line')} of the help text could not be read, so something may be missing here.`)),
      ],
    };
  },
};
