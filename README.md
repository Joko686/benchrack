# benchrack

**A desktop app for four command line tools. Pick one, press start, read the result.**

[![CI](https://github.com/Joko686/benchrack/actions/workflows/ci.yml/badge.svg)](https://github.com/Joko686/benchrack/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/start-dark.png">
  <img alt="The start page of benchrack: crashdummy, argbreak, whatgrew and redtape, each with the result of its last run" src="docs/images/start-light.png">
</picture>

| Tool | What it does |
| --- | --- |
| [crashdummy](https://github.com/Joko686/crashdummy) | kills a program halfway and checks what it leaves behind |
| [argbreak](https://github.com/Joko686/argbreak) | shows which of your script lines break after an update |
| [whatgrew](https://github.com/Joko686/whatgrew) | names the folder that filled your disk |
| [redtape](https://github.com/Joko686/redtape) | runs the commands in your README and checks that the output still matches |

The tools are included and work as they do on the command line; benchrack starts them and
shows their report. Everything happens on your computer.

## Install

Download the file for your system from the
[releases page](https://github.com/Joko686/benchrack/releases):

| System | File |
| --- | --- |
| Windows 10 and 11, x64 | `-setup.exe`, or `-portable.zip` to unpack anywhere |
| Linux, x64 | `.deb`, or `.AppImage` |
| macOS, Apple silicon or Intel | `.dmg` |

**The files are not signed.** Windows shows "Windows protected your PC": More info, Run
anyway. macOS refuses the first start: System Settings, Privacy & Security, Open Anyway.
If you would rather not, compare the file with `SHA256SUMS`, check where it was built with
`gh attestation verify FILE --repo Joko686/benchrack`, or build it yourself.

## crashdummy

Type a command and the folder it works in. It runs about 100 times in copies of that
folder. Each problem comes with the command that shows it again.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/crashdummy-dark.png">
  <img alt="crashdummy gives python convert.py 3 of 5 stars: a killed run leaves a file that is cut off, and a read-only folder leads to an unhandled error" src="docs/images/crashdummy-light.png">
</picture>

## argbreak

Drop the old and the new version of a program, and your scripts. You see the lines that
break, and why.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/argbreak-dark.png">
  <img alt="argbreak marks the option --confirm in line 4 of deploy.sh, which was renamed to --yes" src="docs/images/argbreak-light.png">
</picture>

## whatgrew

Choose a folder or a whole drive. The first scan stores a snapshot, every later one shows
what changed since.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/whatgrew-dark.png">
  <img alt="whatgrew lists build output that grew by 85 MiB, a deleted ISO file, a log file and new npm packages" src="docs/images/whatgrew-light.png">
</picture>

## redtape

Choose a README. Only the commands that you marked in it run. What they print is shown
next to what the README says, and one button writes the new output into the file.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/redtape-dark.png">
  <img alt="redtape shows that the README says tally 1.0.0, while the command prints tally 2.0.0, and offers to update the README" src="docs/images/redtape-light.png">
</picture>

## A window for one tool

`benchrack --tool whatgrew` leaves out the rest. [docs/single-tool.md](docs/single-tool.md)
has more about that, [docs/how-it-works.md](docs/how-it-works.md) about what happens inside.

## Limits

- It shows less than the command line can do. For reports as HTML, checks in CI, or finer
  settings, use the tools directly.
- crashdummy, argbreak and redtape start the programs that you give them or that a README
  names. Only test what you trust. What a tested command does outside of its folder is real.
- redtape has no program for Macs with an Intel processor, so it is missing there. On Linux
  it needs glibc 2.38, as in Ubuntu 24.04; the other tools run on older systems as well.
- One tool runs at a time.
- If benchrack itself is ended by force on Linux or macOS, a running tool may go on until it
  is done. On Windows it ends as well.
- Windows needs the WebView2 runtime, which Windows 11 has and the setup installs if it is
  missing. There is no build for Windows or Linux on ARM.

## Build it

With Rust 1.94 and Node.js 24, on Linux also `libwebkit2gtk-4.1-dev` and `librsvg2-dev`:

```
npm ci
npm run tools
npx tauri build --config app/tauri.release.conf.json
```

## License

[MIT](LICENSE). The fonts Archivo and IBM Plex Mono are under the
[SIL Open Font License](ui/fonts).
