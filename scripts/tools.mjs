// Fetches the released programs of the tools that benchrack ships. Each file has to match
// the SHA-256 in tools.json before anything of it is used.
//
//   node scripts/tools.mjs [FOLDER] [TARGET]     default: tools, and this computer
//   node scripts/tools.mjs --pin NAME VERSION    writes another release into tools.json

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const LIST = new URL('../tools.json', import.meta.url);
const TARGETS = {
  'win32-x64': 'x86_64-pc-windows-msvc',
  'linux-x64': 'x86_64-unknown-linux-musl',
  'linux-arm64': 'aarch64-unknown-linux-musl',
  'darwin-x64': 'x86_64-apple-darwin',
  'darwin-arm64': 'aarch64-apple-darwin',
};
/** redtape names its files in its own way. It has none for the other targets. */
const OTHER_NAMES = {
  'x86_64-pc-windows-msvc': 'windows-x86_64',
  'x86_64-unknown-linux-musl': 'linux-x86_64',
  'aarch64-unknown-linux-musl': 'linux-arm64',
  'aarch64-apple-darwin': 'macos-arm64',
};

/** @type {Record<string, { version: string, files: Record<string, { name: string, sha256: string }> }>} */
const list = JSON.parse(readFileSync(LIST, 'utf8'));

/** @param {string} url @returns {Promise<Response>} */
async function get(url) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (response.ok) return response;
      if (response.status < 500 || attempt === 4) throw new Error(`${url}: ${response.status}`);
    } catch (error) {
      if (attempt === 4 || (error instanceof Error && error.message.startsWith(url))) throw error;
    }
    await new Promise((done) => setTimeout(done, attempt * 2000));
  }
}

/** @param {string} folder @param {string} target */
async function fetchAll(folder, target) {
  mkdirSync(folder, { recursive: true });
  await Promise.all(Object.entries(list).map(async ([tool, { version, files }]) => {
    const file = files[target];
    if (!file) {
      console.log(`${tool} has no program for ${target}`);
      return;
    }
    const response = await get(`https://github.com/Joko686/${tool}/releases/download/v${version}/${file.name}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const sum = createHash('sha256').update(bytes).digest('hex');
    if (sum !== file.sha256) throw new Error(`${file.name} has the SHA-256 ${sum} instead of ${file.sha256}`);
    unpack(tool, bytes, file.name, folder, target.includes('windows') ? '.exe' : '');
    console.log(`${tool} ${version}`);
  }));
}

/** Takes the program and its licence out of an archive. */
function unpack(tool, bytes, name, folder, ending) {
  const temp = mkdtempSync(join(tmpdir(), 'benchrack-tools-'));
  try {
    writeFileSync(join(temp, name), bytes);
    // The tar of Windows reads zip files, the one of Git for Windows does not.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    if (name.endsWith('.zip') && process.platform === 'linux') execFileSync('unzip', ['-q', name], { cwd: temp });
    else execFileSync(tar, ['-xf', name], { cwd: temp });
    const found = (/** @type {string} */ wanted) => {
      const entry = readdirSync(temp, { recursive: true, withFileTypes: true }).find((e) => e.isFile() && e.name === wanted);
      if (!entry) throw new Error(`${name} holds no ${wanted}`);
      return join(entry.parentPath, entry.name);
    };
    copyFileSync(found(tool + ending), join(folder, tool + ending));
    chmodSync(join(folder, tool + ending), 0o755);
    copyFileSync(found('LICENSE'), join(folder, `${tool}-LICENSE.txt`));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** @param {string} tool @param {string} version */
async function pin(tool, version) {
  const release = await (await get(`https://api.github.com/repos/Joko686/${tool}/releases/tags/v${version}`)).json();
  /** @type {Record<string, { name: string, sha256: string }>} */
  const files = {};
  for (const target of Object.values(TARGETS)) {
    const other = OTHER_NAMES[/** @type {keyof typeof OTHER_NAMES} */ (target)];
    const asset = release.assets.find((/** @type {{ name: string }} */ a) => a.name.includes(target) || (other && a.name.includes(other)));
    if (!asset) {
      console.log(`${tool} ${version} has no program for ${target}`);
      continue;
    }
    if (!asset.digest?.startsWith('sha256:')) throw new Error(`${asset.name} has no SHA-256`);
    files[target] = { name: asset.name, sha256: asset.digest.slice('sha256:'.length) };
  }
  if (Object.keys(files).length === 0) throw new Error(`${tool} ${version} has no programs`);
  list[tool] = { version, files };
  writeFileSync(LIST, `${JSON.stringify(list, null, 2)}\n`);
}

const args = process.argv.slice(2);
if (args[0] === '--pin') {
  if (!args[1] || !args[2]) throw new Error('usage: node scripts/tools.mjs --pin NAME VERSION');
  await pin(args[1], args[2]);
} else {
  const target = args[1] ?? TARGETS[/** @type {keyof typeof TARGETS} */ (`${process.platform}-${process.arch}`)];
  if (!target) throw new Error(`There are no programs for ${process.platform} on ${process.arch}`);
  await fetchAll(resolve(args[0] ?? 'tools'), target);
}
