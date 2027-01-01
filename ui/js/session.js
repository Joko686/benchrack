// The run that is going on. It lives longer than a page: the user may look at another
// tool in the meantime.

import { begin, waiting } from './run.js';
import * as store from './store.js';
import { draw } from './strip.js';
import { h } from './dom.js';

/**
 * @typedef {import('./bridge.js').Tool} Tool
 * @typedef {import('./bridge.js').Outcome} Outcome
 * @typedef {import('./run.js').Live} Live
 * @typedef {import('./strip.js').Segment} Segment
 * @typedef {{ request: any, again: (more: object) => void }} Turn  what was asked for, and how to ask once more
 * @typedef {{ id: Tool, live: (live: Live, progress: import('./run.js').Progress) => Live,
 *   unfinished?: (request: any) => string,
 *   result: (report: any, live: Live, bridge: import('./bridge.js').Bridge, turn: Turn) => { summary: string, strip: Segment[], view: unknown[] } }} Page
 * @typedef {{ state: 'running', live: Live, stopping: boolean }
 *   | { state: 'done', strip: Segment[], view: unknown[], notes: string[] }
 *   | { state: 'cancelled', live: Live, hint: string }
 *   | { state: 'failed', live: Live, reason: string, notes: string[], hint: string }} Run
 */

export class Session {
  /** @param {import('./bridge.js').Bridge} bridge @param {(tool: Tool) => void} onChange */
  constructor(bridge, onChange) {
    this.bridge = bridge;
    this.onChange = onChange;
    /** @type {Map<Tool, Run>} */
    this.runs = new Map();
  }

  /** @returns {Tool | null} */
  get running() {
    for (const [tool, run] of this.runs) if (run.state === 'running') return tool;
    return null;
  }

  /** @param {Page} page @param {object} request */
  async start(page, request) {
    if (this.running !== null) return;
    let live = begin();
    const show = (/** @type {Partial<{ stopping: boolean }>} */ extra = {}) => {
      const before = this.runs.get(page.id);
      const stopping = extra.stopping ?? (before?.state === 'running' && before.stopping);
      this.runs.set(page.id, { state: 'running', live, stopping });
      this.onChange(page.id);
    };
    this.runs.delete(page.id);
    show();
    const started = Date.now();
    let silent = true;
    const timer = setInterval(() => {
      if (!silent || Date.now() - started < 2000) return;
      live = waiting(live, Date.now() - started);
      show();
    }, 400);
    /** @type {Outcome} */
    let outcome;
    try {
      outcome = await this.bridge.start({ tool: page.id, ...request }, (event) => {
        // A late message must not bring an ended run back.
        if (this.runs.get(page.id)?.state !== 'running') return;
        if (event.kind === 'progress') silent = false;
        live = event.kind === 'files' ? { ...live, files: event.files } : page.live(live, event.progress);
        show();
      });
    } catch (error) {
      outcome = { result: 'failed', reason: String(error), notes: [] };
    } finally {
      clearInterval(timer);
    }
    this.runs.set(page.id, this.finish(page, outcome, live, request));
    this.onChange(page.id);
  }

  /** @param {Page} page @param {Outcome} outcome @param {Live} live @param {object} request @returns {Run} */
  finish(page, outcome, live, request) {
    const again = (/** @type {object} */ more) => { this.start(page, { ...request, ...more }); };
    // What may have happened although there is no result.
    const hint = outcome.result === 'failed' && outcome.unchanged ? '' : page.unfinished?.(request) ?? '';
    if (outcome.result === 'cancelled') return { state: 'cancelled', live, hint };
    if (outcome.result === 'failed') return { state: 'failed', live, reason: outcome.reason, notes: outcome.notes, hint };
    try {
      const { summary, strip, view } = page.result(outcome.report, live, this.bridge, { request, again });
      store.saveLast(page.id, { text: summary, strip });
      return { state: 'done', strip, view, notes: outcome.notes };
    } catch (error) {
      // The report has the right number but not the promised fields.
      console.error(error);
      return { state: 'failed', live, reason: 'The report of the tool could not be read.', notes: outcome.notes, hint };
    }
  }

  /** @param {Tool} tool */
  async cancel(tool) {
    const run = this.runs.get(tool);
    if (run?.state !== 'running') return;
    this.runs.set(tool, { ...run, stopping: true });
    this.onChange(tool);
    await this.bridge.cancel();
  }
}

/** @param {Segment[]} segments */
export function tiny(segments) {
  const element = h('span', { class: 'strip tiny' });
  draw(element, segments);
  return element;
}
