// What is known about a run while it goes on. Pure functions, so that they can be tested
// without a window.

import { capital, count, duration } from './format.js';
import { idle, kindOf } from './strip.js';

/**
 * @typedef {import('./strip.js').Segment} Segment
 * @typedef {{ event: 'started' | 'step' | 'finished', name: string, done: number, total: number | null,
 *   message: string, verdict?: string }} Progress
 * @typedef {{ segments: Segment[], text: string, files: number | null, tick: number,
 *   phases?: Map<string, Progress> }} Live
 */

/** Bars of a run that does not know how many steps it has. */
const UNKNOWN = 24;
/** A tool may claim any number of steps. */
const MOST_STEPS = 10_000;

/** @param {number | null} [files]  number of files last time, if the run counts files */
export function begin(files = null) {
  return /** @type {Live} */ ({ segments: idle(UNKNOWN), text: '', files, tick: 0 });
}

/**
 * An older tool says nothing while it runs. Shows at least that it does.
 * @param {Live} live
 * @param {number} ms  since the start
 * @returns {Live}
 */
export function waiting(live, ms) {
  const tick = live.tick + 1;
  return { ...live, segments: wandering(tick), text: `Running, ${duration(ms)}`, tick };
}

/** Three bars that move to the right. @param {number} tick */
function wandering(tick) {
  return idle(UNKNOWN).map((segment, i) => ((i + UNKNOWN - (tick % UNKNOWN)) % UNKNOWN < 3 ? { ...segment, kind: /** @type {const} */ ('seen') } : segment));
}

/**
 * crashdummy: a known number of checks. A step without a verdict says what runs now, one
 * with a verdict how it ended.
 * @param {Live} live
 * @param {Progress} progress
 * @returns {Live}
 */
export function checks(live, progress) {
  const total = Math.min(progress.total ?? 0, MOST_STEPS);
  if (progress.event !== 'step' || total === 0) return { ...live, text: capital(progress.message) || live.text };
  const segments = live.segments.length === total ? live.segments.slice() : idle(total);
  const done = Math.min(progress.done, total);
  for (let i = 0; i < done; i += 1) {
    const segment = segments[i];
    if (segment && (segment.kind === 'idle' || segment.kind === 'active')) segments[i] = { ...segment, kind: 'seen' };
  }
  const title = capital(progress.message || progress.name);
  if (progress.verdict !== undefined) {
    // Now the message is the result, and the title is known from the beginning of the check.
    const begun = segments[done - 1];
    const name = begun?.name || capital(progress.name);
    if (begun) segments[done - 1] = { name: `${name}: ${progress.message}`, kind: kindOf(progress.verdict) };
    return { ...live, segments, text: `Checked ${done} of ${total}: ${name}` };
  }
  if (progress.name === 'baseline' || progress.name === 'control') return { ...live, segments, text: title };
  if (done < total) segments[done] = { name: title, kind: 'active' };
  return { ...live, segments, text: `Checking ${Math.min(done + 1, total)} of ${total}: ${title}` };
}

/**
 * argbreak: `compare` is the whole run and says how many phases it has. Each phase counts
 * for itself, two of them run at once, and their totals grow while help pages are found.
 * @param {Live} live
 * @param {Progress} progress
 * @returns {Live}
 */
export function phases(live, progress) {
  const known = new Map(live.phases).set(progress.name, progress);
  let share = 0;
  for (const [name, { event, done, total }] of known) {
    if (name !== 'compare') share += event === 'finished' ? 1 : Math.min(done / (total || Infinity), 1);
  }
  const full = Math.floor(UNKNOWN * Math.min(share / (known.get('compare')?.total || Infinity), 1));
  // A new page makes the total bigger. What is filled stays filled.
  const segments = live.segments.map((segment, i) => (i < full ? { ...segment, kind: /** @type {const} */ ('seen') } : segment));
  const text = progress.event === 'step' ? capital(progress.message) : live.text;
  return { ...live, segments, text, phases: known };
}

/**
 * redtape: a known number of commands. A step says which one runs now.
 * @param {Live} live
 * @param {Progress} progress
 * @returns {Live}
 */
export function commands(live, progress) {
  const total = Math.min(progress.total ?? 0, MOST_STEPS);
  if (progress.event !== 'step' || total === 0) return live;
  const done = Math.min(progress.done, total);
  const before = live.segments.length === total ? live.segments : idle(total);
  const segments = before.map((segment, i) => (i < done ? { ...segment, kind: /** @type {const} */ ('seen') }
    : i === done ? { name: progress.message, kind: /** @type {const} */ ('active') } : segment));
  return { ...live, segments, text: `Running ${Math.min(done + 1, total)} of ${total}: ${progress.message}` };
}

/**
 * whatgrew: counts files. The number of last time is a good guess for this time.
 * @param {Live} live
 * @param {Progress} progress
 * @returns {Live}
 */
export function files(live, progress) {
  const tick = live.tick + 1;
  const text = `${progress.event === 'finished' ? 'Comparing' : 'Scanning'}, ${progress.message || `${count(progress.done)} files`}`;
  if (progress.event === 'started') return { ...live, text: capital(progress.message) || live.text };
  const known = progress.event === 'finished' ? progress.done : live.files;
  if (!known) return { ...live, segments: wandering(tick), text, tick };
  const full = Math.floor(Math.min(progress.done / known, 1) * UNKNOWN);
  const segments = idle(UNKNOWN).map((segment, i) => (i < full ? { ...segment, kind: /** @type {const} */ ('seen') } : segment));
  return { ...live, segments, text, tick };
}
