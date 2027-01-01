# A window for one tool

```
benchrack --tool crashdummy
```

opens a window without the choice of tools and without the side navigation. A copy of
benchrack that is called `crashdummy-gui`, `argbreak-gui` or `whatgrew-gui` does the same
without an argument, so it can be started by a double click.

## For the repositories of the tools

They do not need an interface of their own. The pages, their tests and the releases stay in
this repository, and the tools stay small command line programs without a web view. What a
tool repository can do, from the least work to the most:

1. **Link to it.** One sentence in the README: "With a window:
   [benchrack](https://github.com/Joko686/benchrack)". This is the recommendation.
2. **Open it.** `crashdummy gui` could start `benchrack --tool crashdummy` if `benchrack` is
   on the `PATH`, and print the link otherwise. Nothing is downloaded.
3. **Ship it.** The release workflow of a tool downloads the portable benchrack by its
   SHA-256, renames the program to `crashdummy-gui` and packs it together with its own
   program in a folder `tools` next to it. The page then belongs to the version of benchrack
   that was pinned, and the archive grows by the size of benchrack.

## What the window needs from a tool

- `--version` prints `NAME 1.2.3`. benchrack accepts 0.1.0 up to, but not including, 1.0.0.
- `--json` prints one document with `"schema": 1` on the standard output.
- `--progress json` prints one JSON object per line on the standard error output. Without
  it, the window only shows that the tool is running.
- Options that came later, such as `--bundle`, `--app` and `--probe`, are used if `--help`
  lists them.
- redtape differs in two points: `--version` prints only the number, and the report has
  `"format": 1`. It also has a window of its own, `redtape-gui`.
- An interrupt (Ctrl-Break on Windows, `SIGTERM` elsewhere) ends the tool and lets it clean up. After
  ten seconds it is ended by force, with everything that it started.
