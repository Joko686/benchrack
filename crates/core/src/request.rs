//! What the window asks for, and the arguments that follow from it.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::tool::Tool;
use crate::words;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "tool", rename_all = "lowercase")]
pub enum Request {
    Crashdummy(Crash),
    Argbreak(Compare),
    Whatgrew(Growth),
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Crash {
    /// As typed, for example `python convert.py`.
    pub command: String,
    /// The folder that gets copied and in which the command runs.
    pub folder: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Compare {
    /// A program, a command line or a snapshot file.
    pub old: String,
    pub new: String,
    pub scripts: Vec<PathBuf>,
    /// What scripts call the program, if the file has another name.
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Growth {
    pub folder: PathBuf,
    pub since: Since,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Since {
    Last,
    Day,
    Week,
    First,
}

/// How to start a tool.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Call {
    pub args: Vec<OsString>,
    /// `None` runs the tool in the folder of its own program.
    pub folder: Option<PathBuf>,
}

impl Request {
    pub fn tool(&self) -> Tool {
        match self {
            Request::Crashdummy(_) => Tool::Crashdummy,
            Request::Argbreak(_) => Tool::Argbreak,
            Request::Whatgrew(_) => Tool::Whatgrew,
        }
    }

    /// Checks the input and turns it into arguments. `progress` says whether the
    /// installed version knows `--progress json`.
    pub fn call(&self, progress: bool) -> Result<Call, String> {
        let mut args: Vec<OsString> = Vec::new();
        let common = |args: &mut Vec<OsString>| {
            args.push("--json".into());
            if progress {
                args.extend(["--progress".into(), "json".into()]);
            }
        };
        match self {
            Request::Crashdummy(crash) => {
                let command = words::split(&crash.command)?;
                if command.is_empty() {
                    return Err("Type the command that should be tested.".into());
                }
                let folder = existing_folder(&crash.folder)?;
                common(&mut args);
                args.extend(["--dir".into(), folder.clone().into(), "--".into()]);
                args.extend(command.into_iter().map(OsString::from));
                // A relative program such as `build.cmd` is looked up from here.
                Ok(Call { args, folder: Some(folder) })
            }
            Request::Argbreak(compare) => {
                let old = given(&compare.old, "Choose the old version.")?;
                let new = given(&compare.new, "Choose the new version.")?;
                if !compare.scripts.is_empty() {
                    args.push("scan".into());
                }
                common(&mut args);
                args.extend(["--fail-on".into(), "never".into()]);
                let name = compare.name.trim();
                if !compare.scripts.is_empty() && !name.is_empty() {
                    args.push(format!("--name={name}").into());
                }
                // Nothing after this can be taken for an option.
                args.extend(["--".into(), old.into(), new.into()]);
                for path in &compare.scripts {
                    args.push(existing(path)?.into());
                }
                Ok(Call { args, folder: None })
            }
            Request::Whatgrew(growth) => {
                // Absolute, so it cannot be taken for an option. `--` has another meaning here.
                let folder = existing_folder(&growth.folder)?;
                common(&mut args);
                let since = match growth.since {
                    Since::Last => "last",
                    Since::Day => "1d",
                    Since::Week => "7d",
                    Since::First => "first",
                };
                args.extend(["--since".into(), since.into(), folder.into()]);
                Ok(Call { args, folder: None })
            }
        }
    }
}

fn given<'a>(text: &'a str, missing: &str) -> Result<&'a str, String> {
    let text = text.trim();
    if text.is_empty() { Err(missing.into()) } else { Ok(text) }
}

fn existing(path: &Path) -> Result<PathBuf, String> {
    if path.as_os_str().is_empty() {
        return Err("Choose a folder.".into());
    }
    if !path.is_absolute() {
        return Err(format!("{} is not a full path.", path.display()));
    }
    if !path.exists() {
        return Err(format!("{} does not exist.", path.display()));
    }
    Ok(path.to_owned())
}

fn existing_folder(path: &Path) -> Result<PathBuf, String> {
    let path = existing(path)?;
    if path.is_dir() { Ok(path) } else { Err(format!("{} is not a folder.", path.display())) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(json: serde_json::Value) -> Request {
        serde_json::from_value(json).unwrap()
    }

    fn texts(call: &Call) -> Vec<&str> {
        call.args.iter().map(|a| a.to_str().unwrap()).collect()
    }

    #[test]
    fn a_crash_test() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_str().unwrap();
        let request = read(
            serde_json::json!({"tool": "crashdummy", "command": "python \"my app.py\" --json; ls", "folder": folder}),
        );
        let call = request.call(true).unwrap();
        assert_eq!(
            texts(&call),
            ["--json", "--progress", "json", "--dir", folder, "--", "python", "my app.py", "--json;", "ls"]
        );
        assert_eq!(call.folder.as_deref(), Some(dir.path()));
        assert!(!texts(&request.call(false).unwrap()).contains(&"--progress"));
    }

    #[test]
    fn a_comparison_with_and_without_scripts() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_str().unwrap();
        let mut json = serde_json::json!({"tool": "argbreak", "old": " --version ", "new": "new.exe", "scripts": [folder], "name": "ruff"});
        assert_eq!(
            texts(&read(json.clone()).call(false).unwrap()),
            ["scan", "--json", "--fail-on", "never", "--name=ruff", "--", "--version", "new.exe", folder]
        );
        json["scripts"] = serde_json::json!([]);
        assert_eq!(
            texts(&read(json).call(true).unwrap()),
            ["--json", "--progress", "json", "--fail-on", "never", "--", "--version", "new.exe"]
        );
    }

    #[test]
    fn a_growth_report() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_str().unwrap();
        let request = read(serde_json::json!({"tool": "whatgrew", "folder": folder, "since": "week"}));
        assert_eq!(texts(&request.call(false).unwrap()), ["--json", "--since", "7d", folder]);
    }

    #[test]
    fn missing_input_is_explained() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("file");
        std::fs::write(&file, "").unwrap();
        let crash = |command: &str, folder: &Path| {
            let crash = Crash { command: command.into(), folder: folder.into() };
            Request::Crashdummy(crash).call(true).unwrap_err()
        };
        assert!(crash("  ", dir.path()).contains("command"));
        assert!(crash("a \"b", dir.path()).contains("closing"));
        assert!(crash("a", Path::new("")).contains("Choose a folder"));
        assert!(crash("a", Path::new("--keep")).contains("full path"));
        assert!(crash("a", &dir.path().join("gone")).contains("does not exist"));
        assert!(crash("a", &file).contains("not a folder"));
        let compare = Compare { old: "a".into(), new: " ".into(), scripts: vec![], name: String::new() };
        assert!(Request::Argbreak(compare).call(true).unwrap_err().contains("new version"));
    }

    #[test]
    fn unknown_input_is_refused() {
        for json in [
            r#"{"tool":"rm","folder":"/"}"#,
            r#"{"tool":"whatgrew","folder":"/","since":"--data=x"}"#,
            r#"{"tool":"whatgrew","folder":"/","since":"last","args":["--data"]}"#,
        ] {
            assert!(serde_json::from_str::<Request>(json).is_err(), "{json}");
        }
    }
}
