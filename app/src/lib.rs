//! The window of benchrack.

mod chosen;
mod commands;
mod options;

use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::atomic::Ordering;
use std::time::Duration;

use benchrack_core::probe::{Status, probe};
use benchrack_core::run::Cancel;
use benchrack_core::tool::Tool;
use tauri::webview::Color;
use tauri::{AppHandle, DragDropEvent, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use chosen::Chosen;
use commands::{App, Drop, lock};
use options::Action;

/// A window that shows nothing after this time has failed `--check`.
const CHECK_TIME: Duration = Duration::from_secs(90);

pub fn main() -> ExitCode {
    let program = std::env::current_exe().ok();
    let program = program.as_deref().and_then(|p| p.file_stem()).and_then(|name| name.to_str()).unwrap_or("");
    let args: Vec<String> = std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
    #[cfg(windows)]
    if let [first, process] = args.as_slice()
        && first == benchrack_core::process::INTERRUPT
    {
        let sent = process.parse().is_ok_and(benchrack_core::process::interrupt);
        return ExitCode::from(u8::from(!sent));
    }
    match options::read(program, &args) {
        Ok(Action::Open { only, check }) => open(only, check),
        Ok(Action::Version) => {
            benchrack_core::console::print(&format!("benchrack {}", env!("CARGO_PKG_VERSION")));
            ExitCode::SUCCESS
        }
        Ok(Action::Help) => {
            benchrack_core::console::print(options::HELP);
            ExitCode::SUCCESS
        }
        Err(problem) => {
            benchrack_core::console::print(&format!("benchrack: {problem}\n\n{}", options::HELP));
            ExitCode::from(2)
        }
    }
}

fn open(only: Option<Tool>, check: bool) -> ExitCode {
    // Started again for a moment to stop a tool, see `process::interrupt`.
    #[cfg(windows)]
    if let Ok(own) = std::env::current_exe() {
        benchrack_core::process::set_helper(own);
    }
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::init,
            commands::ready,
            commands::status,
            commands::start,
            commands::cancel,
            commands::choose_program,
            commands::forget_program,
            commands::choose,
            commands::open_folder,
            commands::open_releases,
            commands::set_theme,
            commands::watch_drops,
        ])
        .setup(move |app| {
            let own = own_folder();
            let config = own.clone().or_else(|| app.path().app_config_dir().ok());
            let file = config.map(|folder| folder.join("programs.json"));
            app.manage(App::new(only, check, Chosen::load(file)));
            let size = if only.is_some() { (900.0, 780.0) } else { (1180.0, 820.0) };
            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default());
            if let Some(folder) = own {
                window = window.data_directory(folder.join("page"));
            }
            window
                .title(only.map_or("benchrack", Tool::name))
                .inner_size(size.0, size.1)
                .min_inner_size(360.0, 420.0)
                // F5 would load the page again and forget a tool that is running.
                .browser_accelerator_keys(false)
                .background_color(Color(0xe9, 0xed, 0xef, 0xff))
                // Links in the page have no address, so nothing ever has to be loaded.
                .on_navigation(|url| url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost"))
                .build()?;
            if check {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(CHECK_TIME);
                    benchrack_core::console::print("The window did not become ready.");
                    handle.exit(1);
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(event) = event {
                dragged(window, event);
            }
        })
        .build(tauri::generate_context!());
    let app = match app {
        Ok(app) => app,
        Err(error) => {
            benchrack_core::console::print(&format!("benchrack: the window could not be opened: {error}"));
            return ExitCode::FAILURE;
        }
    };
    let code = app.run_return(|handle, event| {
        if let RunEvent::Exit = event {
            end_run(handle);
        }
    });
    ExitCode::from(u8::try_from(code).unwrap_or(1))
}

/// Where to keep everything instead of the usual folders. For tests, so that they start
/// empty and leave nothing behind.
fn own_folder() -> Option<PathBuf> {
    std::env::var_os("BENCHRACK_DATA").map(PathBuf::from).filter(|path| path.is_absolute())
}

/// Without this, a tool would go on after the window is closed.
fn end_run(handle: &AppHandle) {
    let app = handle.state::<App>();
    app.closing.request();
    if let Some(cancel) = &*lock(&app.running) {
        cancel.request();
    }
    // As long as `run` waits for a tool to clean up, and a bit longer.
    for _ in 0..240 {
        if lock(&app.running).is_none() && app.asking.load(Ordering::SeqCst) == 0 {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn dragged(window: &tauri::Window, event: &DragDropEvent) {
    let (kind, paths, position) = match event {
        DragDropEvent::Enter { paths, position } => ("enter", paths.as_slice(), Some(position)),
        DragDropEvent::Over { position } => ("over", [].as_slice(), Some(position)),
        DragDropEvent::Drop { paths, position } => ("drop", paths.as_slice(), Some(position)),
        DragDropEvent::Leave => ("leave", [].as_slice(), None),
        _ => return,
    };
    // Only Windows reports pixels of the screen. The others count as the page does, although
    // the type says something else.
    let scale = if cfg!(windows) { window.scale_factor().unwrap_or(1.0) } else { 1.0 };
    let (x, y) = position.map_or((-1.0, -1.0), |p| (p.x / scale, p.y / scale));
    let paths = paths.iter().map(|path| path.display().to_string()).collect();
    if let Some(channel) = &*lock(&window.state::<App>().drops) {
        let _ = channel.send(Drop { kind, paths, x, y });
    }
}

/// Prints what `--check` found and returns the exit code.
fn check(handle: &AppHandle, problems: &[String]) -> i32 {
    let mut text = format!("benchrack {}: the window works", env!("CARGO_PKG_VERSION"));
    for tool in Tool::ALL {
        let status = match probe(tool, &commands::places(handle, tool), &Cancel::default()) {
            Status::Ready { path, version, .. } => format!("{version}, {}", path.display()),
            Status::Missing => "not found".into(),
            Status::Misfit { path, version, .. } => format!("{version} does not fit, {}", path.display()),
            Status::Broken { path, reason } => format!("{reason} {}", path.display()),
        };
        text += &format!("\n{}: {status}", tool.name());
    }
    for problem in problems {
        text += &format!("\nproblem in the page: {problem}");
    }
    benchrack_core::console::print(&text);
    i32::from(!problems.is_empty())
}
