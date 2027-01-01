//! What the page can ask for. Everything that comes from there is checked here or in
//! the core.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};

use benchrack_core::locate::Places;
use benchrack_core::probe::{Status, probe};
use benchrack_core::progress::Progress;
use benchrack_core::request::{Own, Request};
use benchrack_core::run::{Cancel, Outcome, run};
use benchrack_core::tool::Tool;
use benchrack_core::{failures, history, surroundings};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State, Theme, Window};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::chosen::Chosen;

pub struct App {
    pub only: Option<Tool>,
    pub check: bool,
    pub chosen: Mutex<Chosen>,
    /// The run that is going on. There is at most one.
    pub running: Mutex<Option<Cancel>>,
    /// Requested when the window closes. Ends the programs that are asked for their version.
    pub closing: Cancel,
    /// How many of them there are.
    pub asking: AtomicUsize,
    /// Folders named in the last report of crashdummy. Only these can be opened.
    pub folders: Mutex<Vec<PathBuf>>,
    pub drops: Mutex<Option<Channel<Drop>>>,
}

impl App {
    pub fn new(only: Option<Tool>, check: bool, chosen: Chosen) -> App {
        App {
            only,
            check,
            chosen: Mutex::new(chosen),
            running: Mutex::default(),
            closing: Cancel::default(),
            asking: AtomicUsize::new(0),
            folders: Mutex::default(),
            drops: Mutex::default(),
        }
    }
}

pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Serialize)]
pub struct Init {
    only: Option<Tool>,
    version: &'static str,
    windows: bool,
}

#[tauri::command]
pub fn init(app: State<'_, App>) -> Init {
    Init { only: app.only, version: env!("CARGO_PKG_VERSION"), windows: cfg!(windows) }
}

/// The page has been drawn. Ends the program if it was started with `--check`.
#[tauri::command(async)]
pub fn ready(handle: AppHandle, problems: Vec<String>) {
    if handle.state::<App>().check {
        handle.exit(crate::check(&handle, &problems));
    }
}

#[tauri::command(async)]
pub fn status(handle: AppHandle, tool: Tool) -> Status {
    ask(&handle, tool, || places(&handle, tool))
}

/// Like `probe`, but closing the window ends it. The places are looked up inside, because
/// that can start a program as well, see `surroundings`.
fn ask(handle: &AppHandle, tool: Tool, places: impl FnOnce() -> Places) -> Status {
    let app = handle.state::<App>();
    app.asking.fetch_add(1, Ordering::SeqCst);
    let status = probe(tool, &places(), &app.closing);
    app.asking.fetch_sub(1, Ordering::SeqCst);
    status
}

pub fn places(handle: &AppHandle, tool: Tool) -> Places {
    let beside = std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_owned));
    let resources = handle.path().resource_dir().ok();
    let bundled = beside.into_iter().chain(resources).map(|folder| folder.join("tools")).collect();
    let chosen = lock(&handle.state::<App>().chosen).get(tool).map(Path::to_owned);
    Places { chosen, bundled, path: Vec::new() }.with_path(surroundings::path().as_deref())
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Event {
    Progress {
        progress: Progress,
    },
    /// How many files the same scan had last time.
    Files {
        files: u64,
    },
}

/// Runs a tool and answers when it has ended.
#[tauri::command(async)]
pub fn start(handle: AppHandle, request: Request, events: Channel<Event>) -> Result<Outcome, String> {
    let app = handle.state::<App>();
    let cancel = Cancel::default();
    {
        let mut running = lock(&app.running);
        if running.is_some() {
            return Err("Another tool is still running.".into());
        }
        *running = Some(cancel.clone());
    }
    let outcome = execute(&handle, &request, &cancel, &events);
    *lock(&app.running) = None;
    let outcome = outcome?;
    if let (Outcome::Report { report, .. }, Request::Crashdummy(_)) = (&outcome, &request) {
        *lock(&app.folders) = folders(report);
    }
    Ok(outcome)
}

fn execute(
    handle: &AppHandle,
    request: &Request,
    cancel: &Cancel,
    events: &Channel<Event>,
) -> Result<Outcome, String> {
    let tool = request.tool();
    let status = probe(tool, &places(handle, tool), cancel);
    if cancel.requested() {
        return Ok(Outcome::Cancelled);
    }
    let Status::Ready { path, can, .. } = status else {
        return Err(format!("{} is not ready.", tool.name()));
    };
    let own = matches!(request, Request::Crashdummy(_)).then(|| own_folders(handle)).flatten();
    let call = request.call(&can, own.as_ref())?;
    if let Request::Whatgrew(growth) = request
        && let Some(files) = history::files(&path, &growth.folder, cancel)
    {
        let _ = events.send(Event::Files { files });
    }
    Ok(run(&path, &call, cancel, |progress| {
        // Nobody listens any more if the page is gone.
        let _ = events.send(Event::Progress { progress });
    }))
}

fn own_folders(handle: &AppHandle) -> Option<Own> {
    failures::folders(&cache(handle)?).ok()
}

fn cache(handle: &AppHandle) -> Option<PathBuf> {
    crate::own_folder().or_else(|| handle.path().app_cache_dir().ok())
}

/// The `folder` of every finding.
fn folders(report: &Value) -> Vec<PathBuf> {
    let list =
        |value: &Value, key: &str| value.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    list(report, "checks")
        .iter()
        .flat_map(|check| list(check, "findings"))
        .filter_map(|finding| finding.get("folder").and_then(Value::as_str).map(PathBuf::from))
        .collect()
}

#[tauri::command]
pub fn cancel(app: State<'_, App>) {
    if let Some(cancel) = &*lock(&app.running) {
        cancel.request();
    }
}

#[tauri::command(async)]
pub fn choose_program(handle: AppHandle, tool: Tool) -> Result<Option<Status>, String> {
    let mut dialog = handle.dialog().file().set_title(format!("Choose the program {}", tool.name()));
    if cfg!(windows) {
        dialog = dialog.add_filter("Programs", &["exe"]);
    }
    let Some(program) = dialog.blocking_pick_file().and_then(|file| file.into_path().ok()) else {
        return Ok(None);
    };
    // Checked before it is remembered, so that a wrong choice changes nothing.
    let status = ask(&handle, tool, || Places { chosen: Some(program.clone()), ..Places::default() });
    if matches!(status, Status::Ready { .. }) {
        lock(&handle.state::<App>().chosen)
            .set(tool, program)
            .map_err(|error| format!("The choice could not be stored: {error}"))?;
    }
    Ok(Some(if status == Status::Missing {
        Status::Broken { path: PathBuf::new(), reason: "The chosen file is not a program.".into() }
    } else {
        status
    }))
}

/// Goes back to the program that is found without a choice.
#[tauri::command(async)]
pub fn forget_program(handle: AppHandle, tool: Tool) -> Result<Status, String> {
    lock(&handle.state::<App>().chosen)
        .forget(tool)
        .map_err(|error| format!("The choice could not be stored: {error}"))?;
    Ok(status(handle, tool))
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum What {
    File,
    Folder,
}

#[tauri::command(async)]
pub fn choose(handle: AppHandle, what: What) -> Option<String> {
    let dialog = handle.dialog().file();
    let chosen = match what {
        What::File => dialog.blocking_pick_file(),
        What::Folder => dialog.blocking_pick_folder(),
    };
    Some(chosen?.into_path().ok()?.display().to_string())
}

#[tauri::command(async)]
pub fn open_folder(handle: AppHandle, path: PathBuf) -> Result<(), String> {
    let known = lock(&handle.state::<App>().folders).contains(&path);
    if !known || !cache(&handle).is_some_and(|own| failures::is_one(&own, &path)) {
        return Err("The folder is not there any more. Only those of the last runs are kept.".into());
    }
    handle.opener().open_path(path.display().to_string(), None::<&str>).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn open_releases(handle: AppHandle, tool: Tool) -> Result<(), String> {
    let url = format!("https://github.com/Joko686/{}/releases/latest", tool.name());
    handle.opener().open_url(url, None::<&str>).map_err(|error| error.to_string())
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Colours {
    Dark,
    Light,
}

/// Gives the title bar the colours of the page.
#[tauri::command]
pub fn set_theme(window: Window, theme: Colours) -> Result<(), String> {
    let theme = match theme {
        Colours::Dark => Theme::Dark,
        Colours::Light => Theme::Light,
    };
    window.set_theme(Some(theme)).map_err(|error| error.to_string())
}

/// Files that are dragged over the window. Positions are in pixels of the page.
#[derive(Debug, Clone, Serialize)]
pub struct Drop {
    pub kind: &'static str,
    pub paths: Vec<String>,
    pub x: f64,
    pub y: f64,
}

#[tauri::command]
pub fn watch_drops(app: State<'_, App>, drops: Channel<Drop>) {
    *lock(&app.drops) = Some(drops);
}

#[cfg(test)]
mod tests {
    use super::folders;
    use serde_json::json;

    #[test]
    fn only_folders_of_findings_are_collected() {
        let report = json!({"folder": "/a", "checks": [
            {"findings": [{"folder": "/b"}, {"summary": "none"}, {"folder": 3}]},
            {"findings": "odd"}, 7,
        ]});
        assert_eq!(folders(&report), [std::path::PathBuf::from("/b")]);
        assert!(folders(&json!([1])).is_empty());
    }
}
