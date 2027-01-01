//! Runs a tool once and reads its report.

use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Command, ExitStatus, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use crate::process::Tree;
use crate::progress::{self, Line, Progress};
use crate::request::Call;
use crate::surroundings;

/// The `schema` number of the reports that benchrack can read.
const SCHEMA: u64 = 1;
/// More than any real report. Keeps a broken program from filling the memory.
const MAX_REPORT: u64 = 64 * 1024 * 1024;
const MAX_LINE: u64 = 64 * 1024;
/// Lines of plain text that are kept to explain a failure.
const MAX_TEXTS: usize = 50;
/// How long a tool may clean up after it was asked to stop.
const PATIENCE: Duration = Duration::from_secs(10);
/// How often the processes that a tool has started are written down.
const LOOK: Duration = Duration::from_secs(2);

/// Set by the window to end a run.
#[derive(Debug, Clone, Default)]
pub struct Cancel(Arc<AtomicBool>);

impl Cancel {
    pub fn request(&self) {
        self.0.store(true, Ordering::Relaxed);
    }

    pub fn requested(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "result", rename_all = "lowercase")]
pub enum Outcome {
    Report {
        report: Value,
        /// Warnings of the tool.
        notes: Vec<String>,
    },
    Cancelled,
    Failed {
        /// One sentence for the user.
        reason: String,
        /// What the tool itself said.
        notes: Vec<String>,
        /// The tool refused an update, so the README is as it was.
        unchanged: bool,
    },
}

enum Heard {
    Line(Line),
    Report(Vec<u8>),
}

/// What is left of a program that has ended.
struct Ended {
    text: Vec<u8>,
    notes: Vec<String>,
    status: Option<ExitStatus>,
}

impl Ended {
    fn without(self, what: &str) -> Outcome {
        let code = self.status.and_then(|s| s.code()).map(|code| format!(" with exit code {code}"));
        failed(format!("The tool ended{} without {what}.", code.unwrap_or_default()), self.notes)
    }
}

/// Blocks until the tool has ended. `on_progress` is called on this thread.
pub fn run(program: &Path, call: &Call, cancel: &Cancel, mut on_progress: impl FnMut(Progress)) -> Outcome {
    if let Some(first) = &call.first {
        match finish(program, first, call.folder.as_deref(), cancel, &mut on_progress) {
            Ok(ended) if ended.status.is_some_and(|status| status.success()) => {}
            // redtape writes the README last, so an error of its own means that it did not.
            Ok(Ended { notes, status, .. }) if matches!(status.and_then(|s| s.code()), Some(1 | 2)) => {
                return Outcome::Failed {
                    reason: "The README was not updated.".into(),
                    notes,
                    unchanged: true,
                };
            }
            Ok(ended) => return ended.without("doing its work"),
            Err(outcome) => return outcome,
        }
    }
    match finish(program, &call.args, call.folder.as_deref(), cancel, &mut on_progress) {
        Ok(ended) => read_report(ended),
        Err(outcome) => outcome,
    }
}

fn read_report(ended: Ended) -> Outcome {
    // The exit code is no sign of failure: crashdummy ends with 1 when a check failed.
    let Ok(mut report) = serde_json::from_slice::<Value>(&ended.text) else {
        return ended.without("a report");
    };
    // redtape calls the number differently.
    let schema = report.get("schema").or_else(|| report.get("format"));
    match schema.map(Value::as_u64) {
        Some(Some(SCHEMA)) => {
            progress::clean(&mut report);
            Outcome::Report { report, notes: ended.notes }
        }
        Some(_) => {
            let reason = "This version of the tool writes reports that benchrack cannot read yet.";
            failed(reason.into(), ended.notes)
        }
        None => ended.without("a report"),
    }
}

/// Runs the program until it ends. The error is an outcome without a report.
fn finish(
    program: &Path,
    args: &[OsString],
    folder: Option<&Path>,
    cancel: &Cancel,
    on_progress: &mut impl FnMut(Progress),
) -> Result<Ended, Outcome> {
    let mut command = command(program, args);
    match folder.or_else(|| program.parent()) {
        Some(folder) => command.current_dir(folder),
        None => &mut command,
    };
    if cancel.requested() {
        return Err(Outcome::Cancelled);
    }
    let mut tree = match Tree::start(&mut command) {
        Ok(tree) => tree,
        Err(error) => {
            return Err(failed(format!("{} could not be started: {error}", program.display()), vec![]));
        }
    };
    let (Some(out), Some(err)) = (tree.child().stdout.take(), tree.child().stderr.take()) else {
        return Err(failed("The output of the tool could not be read.".into(), vec![]));
    };

    let (sender, heard) = mpsc::channel();
    let lines = sender.clone();
    std::thread::spawn(move || read_lines(err, |line| lines.send(Heard::Line(line)).is_ok()));
    std::thread::spawn(move || {
        let mut text = Vec::new();
        // One byte more than allowed shows that it is too long. A read error leaves a
        // broken report, which is noticed below.
        let _ = out.take(MAX_REPORT + 1).read_to_end(&mut text);
        let _ = sender.send(Heard::Report(text));
    });

    let mut text = Vec::new();
    let mut notes: Vec<String> = Vec::new();
    let mut status = None;
    let mut looked = Instant::now();
    loop {
        match heard.recv_timeout(Duration::from_millis(40)) {
            Ok(Heard::Line(Line::Progress(progress))) => on_progress(progress),
            Ok(Heard::Line(Line::Text(note))) if notes.len() < MAX_TEXTS => notes.push(note),
            Ok(Heard::Line(Line::Text(_))) => {}
            Ok(Heard::Report(read)) => text = read,
            Err(RecvTimeoutError::Timeout) => {}
            // Both pipes are closed.
            Err(RecvTimeoutError::Disconnected) => break,
        }
        if looked.elapsed() > LOOK {
            tree.look();
            looked = Instant::now();
        }
        if cancel.requested() {
            tree.stop(PATIENCE);
            return Err(Outcome::Cancelled);
        }
        if text.len() as u64 > MAX_REPORT {
            tree.kill();
            return Err(failed("The report of the tool is too long to be shown.".into(), notes));
        }
        if status.is_none()
            && let Ok(Some(ended)) = tree.try_wait()
        {
            status = Some(ended);
            // A child that was left behind would keep the pipes open.
            tree.kill();
        }
    }
    let status = match status {
        Some(status) => Some(status),
        None => wait(&mut tree, cancel),
    };
    if cancel.requested() {
        tree.stop(PATIENCE);
        return Err(Outcome::Cancelled);
    }

    Ok(Ended { text, notes, status })
}

/// A tool that has closed its output normally ends at once.
fn wait(tree: &mut Tree, cancel: &Cancel) -> Option<ExitStatus> {
    while !cancel.requested() {
        match tree.try_wait() {
            Ok(None) => std::thread::sleep(Duration::from_millis(10)),
            Ok(Some(status)) => return Some(status),
            Err(_) => return None,
        }
    }
    None
}

fn failed(reason: String, notes: Vec<String>) -> Outcome {
    Outcome::Failed { reason, notes, unchanged: false }
}

/// Arguments go to the program as they are, no shell is involved.
pub(crate) fn command(program: &Path, args: &[OsString]) -> Command {
    let mut command = plain_command(program, args);
    surroundings::apply(&mut command);
    command
}

/// With our own environment.
pub(crate) fn plain_command(program: &Path, args: &[OsString]) -> Command {
    let mut command = Command::new(program);
    command.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    command
}

fn read_lines(pipe: impl Read, mut each: impl FnMut(Line) -> bool) {
    let mut reader = BufReader::new(pipe);
    let mut raw = Vec::new();
    loop {
        raw.clear();
        match reader.by_ref().take(MAX_LINE).read_until(b'\n', &mut raw) {
            Ok(0) | Err(_) => return,
            Ok(_) => {}
        }
        // After the receiver is gone, go on reading, so that the tool does not block.
        if let Some(line) = progress::read(&String::from_utf8_lossy(&raw)) {
            each(line);
        }
    }
}
