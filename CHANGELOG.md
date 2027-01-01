# Changelog

## [0.1.1] - 2027-01-01

- Comes with redtape 0.1.2. "Update README" keeps the lines with `...`. Before, it replaced them
  with the full output as soon as another line of the same command was out of date.
- When it is not clear any more what a `...` stands for, the page names the line instead of
  offering the update.
- A double click on the start button no longer cancels the run that it started.

## [0.1.0] - 2027-01-01

- One window for crashdummy, argbreak, whatgrew and redtape: choose a tool, start it, read the result.
- A strip that fills while a tool runs, and a button that ends it with everything it started.
- Pages that show what the command line shows: stars, findings and the command to repeat
  them; the script lines that break, by severity; the folders that grew; the lines of a
  README that are out of date, and a button that updates them.
- Apps that stay open can be tested with a copy of their settings, and each failure has a
  folder to pass on, if the version of crashdummy can do that.
- The tools are included. Another version can be chosen instead.
- `benchrack --tool NAME` opens a window for a single tool.
