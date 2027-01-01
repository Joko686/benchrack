// Remembers the last input and the last result of each tool on this computer.

/**
 * @typedef {import('./strip.js').Segment} Segment
 * @typedef {{ text: string, strip: Segment[] }} Last
 */

/** @param {string} key @returns {unknown} */
function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

/** @param {string} key @param {unknown} value */
function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Nothing depends on it: the fields are empty next time.
  }
}

/**
 * The stored texts for the known fields, everything else from `defaults`.
 * @template {Record<string, string>} T
 * @param {string} tool
 * @param {T} defaults
 * @returns {T}
 */
export function input(tool, defaults) {
  const stored = read(`input.${tool}`);
  const result = { ...defaults };
  if (stored && typeof stored === 'object') {
    for (const key of Object.keys(defaults)) {
      const value = /** @type {Record<string, unknown>} */ (stored)[key];
      if (typeof value === 'string') Object.assign(result, { [key]: value });
    }
  }
  return result;
}

/** @param {string} tool @param {Record<string, string>} values */
export function saveInput(tool, values) {
  write(`input.${tool}`, values);
}

/** @param {string} tool @returns {Last | null} */
export function last(tool) {
  const stored = /** @type {Partial<Last> | null} */ (read(`last.${tool}`));
  if (!stored || typeof stored.text !== 'string' || !Array.isArray(stored.strip)) return null;
  return { text: stored.text, strip: stored.strip };
}

/** @param {string} tool @param {Last} result */
export function saveLast(tool, result) {
  write(`last.${tool}`, result);
}

/** @param {'dark' | 'light'} theme */
export function saveTheme(theme) {
  try {
    localStorage.setItem('theme', theme);
  } catch {
    // The theme of the system is used next time.
  }
}
