// Drives the real program on Windows through the debugging port of its web view, with
// real mouse and key events. Used by the tests and for the screenshots.

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/**
 * Asks a window to close, as its button does. `taskkill` takes the first window of a program,
 * and that is a hidden one of Tauri as soon as another program is in front.
 */
const CLOSE = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices;
public static class Close {
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string type, string title);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  public static void Window(uint process) {
    for (var window = IntPtr.Zero; (window = FindWindowEx(IntPtr.Zero, window, "Tauri Window", null)) != IntPtr.Zero;) {
      uint owner; GetWindowThreadProcessId(window, out owner);
      if (owner == process) PostMessage(window, 0x10, IntPtr.Zero, IntPtr.Zero); // WM_CLOSE
    }
  }
}'`;

export class App {
  /** Starts the program with its own empty data folder. */
  static async open(program, { args = [], env = {} } = {}) {
    const app = new App();
    // The web view of an administrator ignores the variable below. There, the port is set in
    // the registry, see ci.yml.
    const port = Number(process.env.BENCHRACK_TEST_PORT) || await freePort();
    app.data = mkdtempSync(join(tmpdir(), 'benchrack-'));
    app.process = spawn(program, args, {
      env: { ...process.env, BENCHRACK_DATA: app.data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, ...env },
      stdio: 'inherit',
    });
    app.exited = new Promise((resolve) => app.process.on('exit', resolve));
    for (let i = 0; ; i += 1) {
      try {
        const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        const page = targets.find((t) => t.type === 'page' && t.url.startsWith('http'));
        if (page) {
          await app.connect(page.webSocketDebuggerUrl);
          break;
        }
      } catch {
        // Not up yet.
      }
      if (i > 300) {
        const view = spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*${app.data.split(/[\\/]/).pop()}*' } | ForEach-Object CommandLine`], { encoding: 'utf8' });
        throw new Error(`The window cannot be reached at port ${port}. ${app.process.exitCode === null ? 'The program runs' : `The program ended with ${app.process.exitCode}`}, its web view:\n${view.stdout || 'none'}`);
      }
      await sleep(100);
    }
    await app.see('h1, .brand');
    return app;
  }

  async connect(url) {
    this.socket = new WebSocket(url);
    this.waiting = new Map();
    this.problems = [];
    this.next = 1;
    this.socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) this.waiting.get(message.id)?.(message);
      if (message.method === 'Runtime.exceptionThrown') this.problems.push(message.params.exceptionDetails.exception?.description ?? 'exception');
      if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') this.problems.push(message.params.entry.text);
    };
    await new Promise((resolve, reject) => { this.socket.onopen = resolve; this.socket.onerror = reject; });
    await this.send('Runtime.enable');
    await this.send('Log.enable');
  }

  async send(method, params = {}) {
    const id = this.next++;
    const answer = new Promise((resolve) => this.waiting.set(id, resolve));
    this.socket.send(JSON.stringify({ id, method, params }));
    const message = await answer;
    this.waiting.delete(id);
    if (message.error) throw new Error(`${method}: ${message.error.message}`);
    return message.result;
  }

  async run(script) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression: script, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  text(selector = '#page') {
    return this.run(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`);
  }

  /** Waits until an element is there, and until it has the text, if one is given. */
  async see(selector, text = '', seconds = 20) {
    const until = Date.now() + seconds * 1000;
    while (Date.now() < until) {
      const found = await this.run(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((e) => e.checkVisibility() && e.textContent.includes(${JSON.stringify(text)}))`);
      if (found) return;
      await sleep(50);
    }
    throw new Error(`not seen: ${selector} ${text}\n${await this.text('body')}`);
  }

  /** Clicks with the mouse on the middle of the first visible match. */
  async click(selector, text = '') {
    await this.see(selector, text);
    const spot = await this.run(`(() => {
      const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.checkVisibility() && e.textContent.includes(${JSON.stringify(text)}));
      e.scrollIntoView({ block: 'nearest' });
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, ...spot, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
  }

  async type(selector, text) {
    await this.click(selector);
    await this.run(`document.querySelector(${JSON.stringify(selector)}).select()`);
    await this.send('Input.insertText', { text });
  }

  async key(key, code = key, keyCode = { Tab: 9, Enter: 13, ' ': 32 }[key]) {
    const text = key === 'Enter' ? '\r' : key === ' ' ? ' ' : undefined;
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, text });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
  }

  size(width, height) {
    return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }

  /** `whole` also takes what is below the lower edge of the window. */
  async shot(file, { whole = false, scale = 1 } = {}) {
    await this.run('document.fonts.ready.then(() => {})');
    await sleep(250);
    const box = await this.run('({ width: innerWidth, height: innerHeight, all: document.documentElement.scrollHeight })');
    const clip = { x: 0, y: 0, width: box.width, height: whole ? box.all : box.height, scale };
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: whole });
    writeFileSync(file, Buffer.from(data, 'base64'));
  }

  /** Closes the window as the user does. */
  async close() {
    this.socket?.close();
    spawnSync('powershell', ['-NoProfile', '-Command', `${CLOSE}; [Close]::Window(${this.process.pid})`], { stdio: 'ignore' });
    const code = await Promise.race([this.exited, sleep(15_000).then(() => 'late')]);
    if (code === 'late') {
      const { stdout } = spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${this.process.pid} -or $_.ProcessId -eq ${this.process.pid} } | ForEach-Object { "$($_.ProcessId) $($_.ThreadCount) threads $($_.CommandLine)" }; (Get-Process -Id ${this.process.pid}).MainWindowTitle`], { encoding: 'utf8' });
      console.log(`The window is still open after 15 seconds:\n${stdout}`);
      this.process.kill();
    }
    // The web view needs a moment to let go of its files.
    for (let i = 0; i < 20; i += 1) {
      try {
        rmSync(this.data, { recursive: true, force: true });
        break;
      } catch {
        await sleep(250);
      }
    }
    return code;
  }
}
