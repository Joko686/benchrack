// The strip: one bar per step of a run.

import { h } from './dom.js';

/**
 * @typedef {'idle' | 'seen' | 'active' | 'good' | 'warn' | 'bad' | 'skip'} Kind
 * @typedef {{ name: string, kind: Kind, weight?: number }} Segment
 */

/** More bars than this would be thinner than a pixel. */
const MOST = 240;

/** @type {Record<string, Kind>} */
const VERDICTS = { pass: 'good', warn: 'warn', fail: 'bad', skip: 'skip' };

/** @param {string | undefined} verdict @returns {Kind} */
export function kindOf(verdict) {
  return (verdict !== undefined && Object.hasOwn(VERDICTS, verdict) && VERDICTS[verdict]) || 'seen';
}

/** From worst to harmless, to sum up several steps in one bar. @type {Kind[]} */
const ORDER = ['bad', 'warn', 'active', 'good', 'seen', 'skip', 'idle'];

/**
 * Puts neighbours together until at most `MOST` are left. The worst of them stays visible.
 * @param {Segment[]} segments
 * @returns {Segment[]}
 */
export function fit(segments) {
  if (segments.length <= MOST) return segments;
  const step = segments.length / MOST;
  return Array.from({ length: MOST }, (_, i) => {
    const part = segments.slice(Math.floor(i * step), Math.floor((i + 1) * step));
    const worst = part.reduce((a, b) => (ORDER.indexOf(b.kind) < ORDER.indexOf(a.kind) ? b : a));
    return { ...worst, weight: part.reduce((sum, s) => sum + (s.weight ?? 1), 0) };
  });
}

/** @param {number} length @returns {Segment[]} */
export function idle(length) {
  return Array.from({ length }, () => ({ name: '', kind: 'idle' }));
}

/**
 * Draws into `element` and reuses the bars that are there, so that they can grow.
 * @param {HTMLElement} element
 * @param {Segment[]} segments
 * @param {string} [label]  what the strip says, for a screen reader
 */
export function draw(element, segments, label) {
  const bars = fit(segments);
  element.classList.toggle('many', bars.length > 60);
  while (element.childElementCount > bars.length) element.lastElementChild?.remove();
  while (element.childElementCount < bars.length) element.append(h('span'));
  bars.forEach((segment, i) => {
    const bar = /** @type {HTMLElement} */ (element.children[i]);
    if (bar.className !== segment.kind) bar.className = segment.kind;
    bar.title = segment.name;
    bar.style.flexGrow = String(segment.weight ?? 1);
  });
  if (label === undefined) {
    element.setAttribute('aria-hidden', 'true');
  } else {
    element.setAttribute('role', 'img');
    element.setAttribute('aria-label', label);
  }
}
