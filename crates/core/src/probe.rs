//! Finds out whether a tool is there and whether its version fits.

use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::locate::{Origin, Places};
use crate::process::Tree;
use crate::run::command;
use crate::tool::{Tool, Version};

/// A virus scanner may look at a new program for a while before it starts.
const PATIENCE: Duration = Duration::from_secs(20);
const MAX_OUTPUT: u64 = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Status {
    Ready {
        path: PathBuf,
        origin: Origin,
        version: Version,
        /// Knows `--progress json`.
        progress: bool,
    },
    Missing,
    /// It works, but benchrack does not know the reports of this version.
    Misfit {
        path: PathBuf,
        version: Version,
        oldest: Version,
        too_new: Version,
    },
    /// Something else with the name of the tool, or a damaged file.
    Broken {
        path: PathBuf,
        reason: String,
    },
}

pub fn probe(tool: Tool, places: &Places) -> Status {
    let Some((path, origin)) = places.find(tool) else {
        return Status::Missing;
    };
    let version = match ask(&path, &["--version".into()]).and_then(|text| read_version(tool, &text)) {
        Ok(version) => version,
        Err(reason) => return Status::Broken { path, reason },
    };
    if !tool.fits(version) {
        return Status::Misfit { path, version, oldest: tool.oldest(), too_new: tool.too_new() };
    }
    // The option is newer than the oldest version that fits. Without it, benchrack shows
    // that the tool is running, but not how far it is.
    let progress = ask(&path, &["--help".into()]).is_ok_and(|help| help.contains("--progress"));
    Status::Ready { path, origin, version, progress }
}

fn read_version(tool: Tool, text: &str) -> Result<Version, String> {
    let mut words = text.split_whitespace();
    let name = words.next();
    match words.next().and_then(Version::parse) {
        Some(version) if name == Some(tool.name()) => Ok(version),
        _ => Err(format!("This program does not answer like {}.", tool.name())),
    }
}

/// The standard output of the program with these arguments.
pub(crate) fn ask(program: &Path, args: &[OsString]) -> Result<String, String> {
    let mut command = command(program, args);
    command.stderr(std::process::Stdio::null());
    let mut tree = Tree::start(&mut command).map_err(|error| format!("It could not be started: {error}"))?;
    let Some(out) = tree.child().stdout.take() else {
        return Err("Its output could not be read.".into());
    };
    let reader = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = out.take(MAX_OUTPUT).read_to_end(&mut text);
        text
    });
    let deadline = Instant::now() + PATIENCE;
    while !reader.is_finished() || matches!(tree.try_wait(), Ok(None)) {
        if Instant::now() > deadline {
            return Err(format!("It did not answer within {} seconds.", PATIENCE.as_secs()));
        }
        std::thread::sleep(Duration::from_millis(3));
    }
    let text = reader.join().map_err(|_| "Its output could not be read.".to_owned())?;
    Ok(String::from_utf8_lossy(&text).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_answer_has_to_name_the_tool() {
        let read = |text| read_version(Tool::Whatgrew, text);
        assert_eq!(read("whatgrew 0.1.0\r\n").unwrap().to_string(), "0.1.0");
        for other in ["", "0.1.0", "argbreak 0.1.0", "whatgrew", "whatgrew next"] {
            assert!(read(other).is_err(), "{other}");
        }
    }
}
