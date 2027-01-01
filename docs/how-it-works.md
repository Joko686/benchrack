# How it works

benchrack does not test, compare or measure anything itself. It starts the command line
programs and shows their report.

| Folder | Content |
| --- | --- |
| `crates/core` | finds a tool, checks its version, builds its arguments, runs it, reads progress and report, ends it. Knows nothing about windows |
| `app` | the window, made with [Tauri](https://tauri.app), and the few commands that the page may call |
| `ui` | the page: plain HTML, CSS and JavaScript modules, no framework and no build step |
| `crates/fake-tool` | a stand-in for the tools in the tests, which hangs, floods or lies on request |

## Which program is started

In this order: the one that was chosen in the window, the one in the folder `tools` next to
benchrack, the one on the `PATH`. `benchrack --check` opens the window for a moment and
prints which ones it found.

## What it is careful about

- Arguments are passed as a list. There is no shell, so `;`, `&` or `$(...)` in a field is
  plain text for the tool.
- What a tool prints is not trusted. It can quote file names and output of programs that
  somebody else wrote. The page only ever sets it as text, control characters are removed,
  and a report over 64 MiB is refused.
- The page cannot load anything from a network. Its security policy allows its own files,
  and the window does not follow links.
- The page may call twelve commands. The one that starts a tool passes on the command that
  you typed, as that is what crashdummy and argbreak are for. redtape runs the marked
  commands of the README that you choose, and writes into it only after you pressed the
  button for that, together with the images that the README asks for. The one that opens a
  folder only opens those of a failure, which benchrack keeps itself.
- A tool and everything it starts belong together: a job object on Windows, a process group
  on Linux and macOS. They end when you cancel or close the window.

## Working on it

```
cargo run -p benchrack
cargo test --workspace
npm ci && npm run check && npm test
```

Put the tools into `target/debug/tools` with `node scripts/tools.mjs target/debug/tools`.
On Windows, `tests/window/real-tools.mjs` uses the built program by mouse and keyboard and
compares what it shows with the command line. `tools.json` says which release of each tool
is shipped; `node scripts/tools.mjs --pin whatgrew 0.1.0` changes it.
