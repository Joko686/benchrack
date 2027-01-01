//! What the window asks for, and the arguments that follow from it.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::probe::Ability;
use crate::tool::Tool;
use crate::words;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "tool", rename_all = "lowercase")]
pub enum Request {
    Crashdummy(Crash),
    Argbreak(Compare),
    Whatgrew(Growth),
    Redtape(Readme),
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Crash {
    /// As typed, for example `python convert.py`.
    pub command: String,
    /// The folder that gets copied and in which the command runs.
    pub folder: PathBuf,
    /// The command stays open until somebody closes it.
    #[serde(default)]
    pub app: bool,
    /// How such an app shows that it has started, for example `port:8080`.
    #[serde(default)]
    pub ready: String,
    /// Settings of which such an app gets a copy.
    #[serde(default)]
    pub data: PathBuf,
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
    /// Try options that seem gone with the new version.
    #[serde(default)]
    pub probe: bool,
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

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Readme {
    pub file: PathBuf,
    /// Where to look for programs first, for example the folder of a fresh build.
    #[serde(default)]
    pub path: PathBuf,
    /// Write the new output into the file before it is checked.
    #[serde(default)]
    pub update: bool,
}

/// How to start a tool.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Call {
    /// Arguments of a run without a report that has to succeed before.
    pub first: Option<Vec<OsString>>,
    pub args: Vec<OsString>,
    /// `None` runs the tool in the folder of its own program.
    pub folder: Option<PathBuf>,
}

/// Folders of benchrack itself that a test with crashdummy needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Own {
    /// Does not exist yet. crashdummy keeps there what belongs to failures.
    pub bundle: PathBuf,
    /// Where an app runs that needs no folder.
    pub empty: PathBuf,
}

impl Request {
    pub fn tool(&self) -> Tool {
        match self {
            Request::Crashdummy(_) => Tool::Crashdummy,
            Request::Argbreak(_) => Tool::Argbreak,
            Request::Whatgrew(_) => Tool::Whatgrew,
            Request::Redtape(_) => Tool::Redtape,
        }
    }

    /// Checks the input and turns it into arguments that this version of the tool knows.
    pub fn call(&self, can: &[Ability], own: Option<&Own>) -> Result<Call, String> {
        let mut args: Vec<OsString> = Vec::new();
        let common = |args: &mut Vec<OsString>| {
            args.push("--json".into());
            if can.contains(&Ability::Progress) {
                args.extend(["--progress".into(), "json".into()]);
            }
        };
        match self {
            Request::Crashdummy(crash) => {
                let command = command(&crash.command)?;
                let folder = match own {
                    // An app such as an editor does not belong to a project.
                    Some(own) if crash.app && crash.folder.as_os_str().is_empty() => own.empty.clone(),
                    _ => existing_folder(&crash.folder)?,
                };
                common(&mut args);
                if crash.app {
                    if !can.contains(&Ability::App) {
                        return Err("This version of crashdummy cannot test apps that stay open.".into());
                    }
                    args.push("--app".into());
                    let ready = crash.ready.trim();
                    if ready.ends_with(':') {
                        return Err("Say how the app shows that it has started.".into());
                    }
                    if !ready.is_empty() {
                        args.push(format!("--ready={ready}").into());
                    }
                    if !crash.data.as_os_str().is_empty() {
                        if !can.contains(&Ability::Data) {
                            return Err("This version of crashdummy cannot copy settings.".into());
                        }
                        args.extend(["--data".into(), existing(&crash.data)?.into()]);
                    }
                }
                if let Some(own) = own.filter(|_| can.contains(&Ability::Bundle)) {
                    args.extend(["--bundle".into(), own.bundle.clone().into()]);
                }
                args.extend(["--dir".into(), folder.clone().into(), "--".into()]);
                args.extend(command.into_iter().map(OsString::from));
                // A relative program such as `build.cmd` is looked up from here.
                Ok(Call { first: None, args, folder: Some(folder) })
            }
            Request::Argbreak(compare) => {
                let old = given(&compare.old, "Choose the old version.")?;
                let new = given(&compare.new, "Choose the new version.")?;
                if !compare.scripts.is_empty() {
                    args.push("scan".into());
                }
                common(&mut args);
                args.extend(["--fail-on".into(), "never".into()]);
                if compare.probe {
                    if !can.contains(&Ability::Probe) {
                        return Err("This version of argbreak cannot try options.".into());
                    }
                    args.push("--probe".into());
                }
                let name = compare.name.trim();
                if !compare.scripts.is_empty() && !name.is_empty() {
                    args.push(format!("--name={name}").into());
                }
                // Nothing after this can be taken for an option.
                args.extend(["--".into(), old.into(), new.into()]);
                for path in &compare.scripts {
                    args.push(existing(path)?.into());
                }
                Ok(Call { first: None, args, folder: None })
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
                Ok(Call { first: None, args, folder: None })
            }
            Request::Redtape(readme) => {
                if readme.file.as_os_str().is_empty() {
                    return Err("Choose a README.".into());
                }
                let file = existing(&readme.file)?;
                if !file.is_file() {
                    return Err(format!("{} is not a file.", file.display()));
                }
                let mut ends: Vec<OsString> = Vec::new();
                if !readme.path.as_os_str().is_empty() {
                    ends.extend(["--path".into(), existing_folder(&readme.path)?.into()]);
                }
                // Absolute, so it cannot be taken for an option.
                ends.push(file.into());
                args.push("check".into());
                common(&mut args);
                args.extend(ends.iter().cloned());
                let first = readme
                    .update
                    .then(|| ["update".into(), "--yes".into()].into_iter().chain(ends).collect());
                Ok(Call { first, args, folder: None })
            }
        }
    }
}

/// A path of a program may contain blanks, so a text that is a file counts as one word.
fn command(text: &str) -> Result<Vec<String>, String> {
    let text = text.trim();
    if text.is_empty() {
        return Err("Type the command that should be tested.".into());
    }
    let path = Path::new(text);
    if cfg!(target_os = "macos")
        && let Some(program) = program_of_app(path)
    {
        return Ok(vec![program]);
    }
    if path.is_absolute() && path.is_file() { Ok(vec![text.to_owned()]) } else { words::split(text) }
}

/// On macOS an app is a folder with the program in it.
fn program_of_app(app: &Path) -> Option<String> {
    app.extension().filter(|e| e.eq_ignore_ascii_case("app"))?;
    let folder = app.join("Contents").join("MacOS");
    let named = folder.join(app.file_stem()?);
    let mut files = folder.read_dir().ok()?.filter_map(|entry| Some(entry.ok()?.path()));
    let program = if named.is_file() { named } else { files.next().filter(|_| files.next().is_none())? };
    program.to_str().map(str::to_owned)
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

    const ALL: &[Ability] =
        &[Ability::Progress, Ability::Bundle, Ability::App, Ability::Data, Ability::Probe];

    fn read(json: serde_json::Value) -> Request {
        serde_json::from_value(json).unwrap()
    }

    fn texts(call: &Call) -> Vec<&str> {
        call.args.iter().map(|a| a.to_str().unwrap()).collect()
    }

    #[test]
    fn the_program_of_a_macos_app_is_found() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("My Notes.app");
        let folder = app.join("Contents").join("MacOS");
        std::fs::create_dir_all(&folder).unwrap();
        assert_eq!(program_of_app(&app), None);
        std::fs::write(folder.join("notes"), "").unwrap();
        assert_eq!(program_of_app(&app).as_deref(), folder.join("notes").to_str());
        std::fs::write(folder.join("helper"), "").unwrap();
        assert_eq!(program_of_app(&app), None);
        std::fs::write(folder.join("My Notes"), "").unwrap();
        assert_eq!(program_of_app(&app).as_deref(), folder.join("My Notes").to_str());
        assert_eq!(program_of_app(dir.path()), None);
    }

    #[test]
    fn a_crash_test() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_str().unwrap();
        let request = read(
            serde_json::json!({"tool": "crashdummy", "command": "python \"my app.py\" --json; ls", "folder": folder}),
        );
        let call = request.call(ALL, None).unwrap();
        assert_eq!(
            texts(&call),
            ["--json", "--progress", "json", "--dir", folder, "--", "python", "my app.py", "--json;", "ls"]
        );
        assert_eq!(call.folder.as_deref(), Some(dir.path()));
        assert!(!texts(&request.call(&[], None).unwrap()).contains(&"--progress"));
    }

    #[test]
    fn a_readme_is_checked_and_updated() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_str().unwrap();
        let file = dir.path().join("READ ME.md");
        std::fs::write(&file, "").unwrap();
        let file = file.to_str().unwrap();
        let call = read(serde_json::json!({"tool": "redtape", "file": file})).call(ALL, None).unwrap();
        assert_eq!(texts(&call), ["check", "--json", "--progress", "json", file]);
        assert_eq!(call.first, None);
        let call = read(serde_json::json!({"tool": "redtape", "file": file, "path": folder, "update": true}))
            .call(&[], None)
            .unwrap();
        assert_eq!(texts(&call), ["check", "--json", "--path", folder, file]);
        assert_eq!(call.first.unwrap(), ["update", "--yes", "--path", folder, file]);
        for bad in ["", "README.md", folder] {
            assert!(
                read(serde_json::json!({"tool": "redtape", "file": bad})).call(ALL, None).is_err(),
                "{bad}"
            );
        }
    }

    #[test]
    fn a_comparison_with_and_without_scripts() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_str().unwrap();
        let mut json = serde_json::json!({"tool": "argbreak", "old": " --version ", "new": "new.exe", "scripts": [folder], "name": "ruff"});
        assert_eq!(
            texts(&read(json.clone()).call(&[], None).unwrap()),
            ["scan", "--json", "--fail-on", "never", "--name=ruff", "--", "--version", "new.exe", folder]
        );
        json["scripts"] = serde_json::json!([]);
        assert_eq!(
            texts(&read(json).call(ALL, None).unwrap()),
            ["--json", "--progress", "json", "--fail-on", "never", "--", "--version", "new.exe"]
        );
    }

    #[test]
    fn a_growth_report() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_str().unwrap();
        let request = read(serde_json::json!({"tool": "whatgrew", "folder": folder, "since": "week"}));
        assert_eq!(texts(&request.call(&[], None).unwrap()), ["--json", "--since", "7d", folder]);
    }

    #[test]
    fn newer_options_are_used_only_if_the_tool_knows_them() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_str().unwrap();
        let app = read(
            serde_json::json!({"tool": "crashdummy", "command": "serve", "folder": folder, "app": true, "ready": "port:8080"}),
        );
        let own = Own { bundle: "new".into(), empty: "empty".into() };
        let bundle = Some(&own);
        assert_eq!(
            texts(&app.call(&[Ability::App, Ability::Bundle], bundle).unwrap()),
            ["--json", "--app", "--ready=port:8080", "--bundle", "new", "--dir", folder, "--", "serve"]
        );
        assert!(app.call(&[Ability::Bundle], bundle).unwrap_err().contains("stay open"));
        let command = read(serde_json::json!({"tool": "crashdummy", "command": "make", "folder": folder}));
        assert!(!texts(&command.call(&[], bundle).unwrap()).contains(&"--bundle"));

        let mut editor = serde_json::json!({"tool": "crashdummy", "command": "edit", "folder": "", "app": true, "ready": "window"});
        let call = read(editor.clone()).call(ALL, bundle).unwrap();
        assert_eq!(call.folder.as_deref(), Some(Path::new("empty")));
        assert!(read(editor.clone()).call(ALL, None).is_err());
        editor["data"] = folder.into();
        let call = read(editor.clone()).call(ALL, bundle).unwrap();
        assert!(texts(&call).windows(2).any(|pair| pair == ["--data", folder]));
        assert!(read(editor.clone()).call(&[Ability::App], bundle).unwrap_err().contains("copy settings"));
        editor["ready"] = "port:".into();
        assert!(read(editor).call(ALL, bundle).unwrap_err().contains("has started"));

        let probe = read(
            serde_json::json!({"tool": "argbreak", "old": "a", "new": "b", "scripts": [], "probe": true}),
        );
        assert!(texts(&probe.call(ALL, None).unwrap()).contains(&"--probe"));
        assert!(probe.call(&[], None).unwrap_err().contains("cannot try"));
    }

    #[test]
    fn a_program_path_with_blanks_needs_no_quotes() {
        let dir = tempfile::tempdir().unwrap();
        let program = dir.path().join("my app.exe");
        let text = program.to_str().unwrap();
        std::fs::write(&program, "").unwrap();
        assert_eq!(command(&format!(" {text} ")).unwrap(), [text]);
        assert_eq!(command(&format!("\"{text}\" -x")).unwrap(), [text, "-x"]);
    }

    #[test]
    fn missing_input_is_explained() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("file");
        std::fs::write(&file, "").unwrap();
        let crash = |command: &str, folder: &Path| {
            let crash = Crash {
                command: command.into(),
                folder: folder.into(),
                app: false,
                ready: String::new(),
                data: PathBuf::new(),
            };
            Request::Crashdummy(crash).call(ALL, None).unwrap_err()
        };
        assert!(crash("  ", dir.path()).contains("command"));
        assert!(crash("a \"b", dir.path()).contains("closing"));
        assert!(crash("a", Path::new("")).contains("Choose a folder"));
        assert!(crash("a", Path::new("--keep")).contains("full path"));
        assert!(crash("a", &dir.path().join("gone")).contains("does not exist"));
        assert!(crash("a", &file).contains("not a folder"));
        let compare =
            Compare { old: "a".into(), new: " ".into(), scripts: vec![], name: String::new(), probe: false };
        assert!(Request::Argbreak(compare).call(ALL, None).unwrap_err().contains("new version"));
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
