// Pieces that several pages use.

import { h } from './dom.js';

/**
 * @param {string} summary
 * @param {import('./dom.js').Child[]} items
 * @param {{ open?: boolean, two?: boolean }} [options]
 */
export function more(summary, items, { open = false, two = false } = {}) {
  return h('details', { open }, h('summary', {}, summary), h('ul', { class: two && 'two' }, items.map((item) => h('li', {}, item))));
}

/** @param {string} text */
export function headline(text) {
  return h('span', { class: 'headline' }, text);
}

/**
 * A button that puts a text on the clipboard and says so.
 * @param {string} text
 */
export function copyButton(text) {
  const button = h('button', { type: 'button', class: 'quiet', onclick: copy }, 'Copy command');
  /** @type {number | undefined} */
  let timer;
  async function copy() {
    const done = await toClipboard(text);
    button.textContent = done ? 'Copied' : 'Copying failed';
    clearTimeout(timer);
    timer = window.setTimeout(() => { button.textContent = 'Copy command'; }, 2000);
  }
  return button;
}

/** @param {string} text */
async function toClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Some web views allow only the old way.
    const area = h('textarea', { class: 'unseen' });
    area.value = text;
    document.body.append(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    return done;
  }
}

/**
 * Buttons of which one is pressed.
 * @template {string} T
 * @param {string} label
 * @param {[T, string][]} choices
 * @param {T} chosen
 * @param {(choice: T) => void} onChoose
 */
export function segments(label, choices, chosen, onChoose) {
  const buttons = choices.map(([id, text]) =>
    h('button', { type: 'button', 'aria-pressed': String(id === chosen), onclick: () => choose(id) }, text));
  /** @param {T} id */
  function choose(id) {
    choices.forEach(([other], i) => buttons[i]?.setAttribute('aria-pressed', String(other === id)));
    onChoose(id);
  }
  return h('div', { role: 'group', 'aria-label': label, class: 'segments' }, buttons);
}

/**
 * A text field with a button that opens a dialog of the system.
 * @param {{ label: string, name: string, value: string, placeholder?: string, button?: string,
 *   onInput: (value: string) => void, onBrowse?: () => Promise<string | null>, browseLabel?: string }} options
 */
export function textField({ label, name, value, placeholder, onInput, onBrowse, browseLabel }) {
  const input = h('input', {
    name, value, placeholder, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off',
    oninput: () => onInput(input.value),
  });
  const browse = onBrowse && h('button', {
    type: 'button', 'aria-label': browseLabel,
    onclick: async () => {
      const path = await onBrowse();
      if (path === null) return;
      input.value = path;
      onInput(path);
    },
  }, 'Browse');
  // The button is outside of the label, otherwise a click on the text would press it.
  const id = `field-${name}`;
  input.id = id;
  return h('div', { class: 'field' }, h('label', { for: id }, label), h('div', { class: 'box' }, input, browse));
}
