// Everything that the page can ask the program for. See app/src/commands.rs.

/**
 * @typedef {'crashdummy' | 'argbreak' | 'whatgrew' | 'redtape'} Tool
 * @typedef {'progress' | 'bundle' | 'app' | 'data' | 'probe'} Ability  what this version of a tool knows
 * @typedef {{ state: 'ready', path: string, origin: 'chosen' | 'bundled' | 'path', version: string, can: Ability[] }
 *   | { state: 'missing' }
 *   | { state: 'misfit', path: string, version: string, oldest: string, too_new: string }
 *   | { state: 'broken', path: string, reason: string }} Status
 * @typedef {{ result: 'report', report: any, notes: string[] }
 *   | { result: 'cancelled' }
 *   | { result: 'failed', reason: string, notes: string[], unchanged?: boolean }} Outcome
 * @typedef {{ kind: 'progress', progress: import('./run.js').Progress } | { kind: 'files', files: number }} Event
 * @typedef {{ kind: 'enter' | 'over' | 'drop' | 'leave', paths: string[], x: number, y: number }} Drop
 * @typedef {{
 *   init(): Promise<{ only: Tool | null, version: string, windows: boolean }>,
 *   ready(problems: string[]): Promise<void>,
 *   status(tool: Tool): Promise<Status>,
 *   start(request: object, onEvent: (event: Event) => void): Promise<Outcome>,
 *   cancel(): Promise<void>,
 *   chooseProgram(tool: Tool): Promise<Status | null>,
 *   forgetProgram(tool: Tool): Promise<Status>,
 *   choose(what: 'file' | 'folder'): Promise<string | null>,
 *   openFolder(path: string): Promise<void>,
 *   openReleases(tool: Tool): Promise<void>,
 *   setTheme(theme: 'dark' | 'light'): Promise<void>,
 *   watchDrops(onDrop: (drop: Drop) => void): Promise<void>,
 * }} Bridge
 */

/** @returns {Bridge} */
export function connect() {
  const { invoke, Channel } = /** @type {any} */ (window).__TAURI__.core;
  /** @param {(message: any) => void} listener */
  const channel = (listener) => {
    const made = new Channel();
    made.onmessage = listener;
    return made;
  };
  return {
    init: () => invoke('init'),
    ready: (problems) => invoke('ready', { problems }),
    status: (tool) => invoke('status', { tool }),
    start: (request, onEvent) => invoke('start', { request, events: channel(onEvent) }),
    cancel: () => invoke('cancel'),
    chooseProgram: (tool) => invoke('choose_program', { tool }),
    forgetProgram: (tool) => invoke('forget_program', { tool }),
    choose: (what) => invoke('choose', { what }),
    openFolder: (path) => invoke('open_folder', { path }),
    openReleases: (tool) => invoke('open_releases', { tool }),
    setTheme: (theme) => invoke('set_theme', { theme }),
    watchDrops: (onDrop) => invoke('watch_drops', { drops: channel(onDrop) }),
  };
}
