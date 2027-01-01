//! Finds out whether a tool is there and whether its version fits.

use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::locate::{Origin, Places};
use crate::process::Tree;
use crate::run::{Cancel, command};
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
        /// What this version can do beyond the oldest one that fits.
        can: Vec<Ability>,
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

/// Options that came after the oldest version that fits. They are looked up in the help
/// text, so that a version between two releases is understood as well.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Ability {
    /// Says how far it is.
    Progress,
    /// crashdummy keeps a folder for each failure.
    Bundle,
    /// crashdummy tests apps that stay open.
    App,
    /// crashdummy gives an app a copy of real settings.
    Data,
    /// argbreak tries suspicious options for real.
    Probe,
}

impl Ability {
    const ALL: [Ability; 5] =
        [Ability::Progress, Ability::Bundle, Ability::App, Ability::Data, Ability::Probe];

    fn option(self) -> &'static str {
        match self {
            Ability::Progress => "--progress",
            Ability::Bundle => "--bundle",
            Ability::App => "--app",
            Ability::Data => "--data",
            Ability::Probe => "--probe",
        }
    }
}

fn abilities(help: &str) -> Vec<Ability> {
    // An option counts where it is explained, not where another text mentions it.
    let options: Vec<&str> = help
        .lines()
        .map(str::trim_start)
        .filter(|line| line.starts_with('-'))
        .flat_map(|line| line.split([' ', ',', '=']).take(3))
        .collect();
    Ability::ALL.into_iter().filter(|ability| options.contains(&ability.option())).collect()
}

/// `cancel` ends the program that is being asked.
pub fn probe(tool: Tool, places: &Places, cancel: &Cancel) -> Status {
    let Some((path, origin)) = places.find(tool) else {
        return Status::Missing;
    };
    let version = match ask(&path, &["--version".into()], cancel).and_then(|text| read_version(tool, &text)) {
        Ok(version) => version,
        Err(reason) => return Status::Broken { path, reason },
    };
    // redtape does not say its name there, and has its options below a command.
    let help: &[OsString] =
        if tool == Tool::Redtape { &["check".into(), "--help".into()] } else { &["--help".into()] };
    let help = ask(&path, help, cancel).unwrap_or_default();
    if tool == Tool::Redtape && !help.contains("Usage: redtape check") {
        return Status::Broken { path, reason: other(tool) };
    }
    if !tool.fits(version) {
        return Status::Misfit { path, version, oldest: tool.oldest(), too_new: tool.too_new() };
    }
    Status::Ready { path, origin, version, can: abilities(&help) }
}

fn read_version(tool: Tool, text: &str) -> Result<Version, String> {
    let text = text.trim();
    let named = text.strip_prefix(tool.name()).filter(|rest| rest.starts_with(' '));
    let version = if tool == Tool::Redtape { named.or(Some(text)) } else { named };
    version.and_then(|rest| Version::parse(rest.split_whitespace().next()?)).ok_or_else(|| other(tool))
}

fn other(tool: Tool) -> String {
    format!("This program does not answer like {}.", tool.name())
}

/// The standard output of the program with these arguments.
pub(crate) fn ask(program: &Path, args: &[OsString], cancel: &Cancel) -> Result<String, String> {
    ask_within(&mut command(program, args), PATIENCE, cancel)
}

pub(crate) fn ask_within(
    command: &mut Command,
    patience: Duration,
    cancel: &Cancel,
) -> Result<String, String> {
    if cancel.requested() {
        return Err("Cancelled.".into());
    }
    command.stderr(std::process::Stdio::null());
    let mut tree = Tree::start(command).map_err(|error| format!("It could not be started: {error}"))?;
    let Some(out) = tree.child().stdout.take() else {
        return Err("Its output could not be read.".into());
    };
    let reader = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = out.take(MAX_OUTPUT).read_to_end(&mut text);
        text
    });
    let deadline = Instant::now() + patience;
    while !reader.is_finished() || matches!(tree.try_wait(), Ok(None)) {
        if cancel.requested() {
            return Err("Cancelled.".into());
        }
        if Instant::now() > deadline {
            return Err(format!("It did not answer within {} seconds.", patience.as_secs()));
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
    fn options_count_only_where_they_are_explained() {
        let help = "Usage: crashdummy\n      --bundle <DIR>\n          like --app\n  -p, --progress=<FORMAT>\n  --application";
        assert_eq!(abilities(help), [Ability::Progress, Ability::Bundle]);
        assert!(abilities("").is_empty());
    }

    #[test]
    fn the_answer_has_to_name_the_tool() {
        let read = |text| read_version(Tool::Whatgrew, text);
        assert_eq!(read("whatgrew 0.1.0\r\n").unwrap().to_string(), "0.1.0");
        for other in ["", "0.1.0", "argbreak 0.1.0", "whatgrew", "whatgrew next"] {
            assert!(read(other).is_err(), "{other}");
        }
        for text in ["0.1.0\n", "redtape 0.1.0 (abc)"] {
            assert_eq!(read_version(Tool::Redtape, text).unwrap().to_string(), "0.1.0");
        }
        assert!(read_version(Tool::Redtape, "argbreak 0.1.0").is_err());
    }
}
