/// The page may call these and nothing else. Each one needs its permission in
/// `capabilities/window.json`.
const COMMANDS: &[&str] = &[
    "init",
    "ready",
    "status",
    "start",
    "cancel",
    "choose_program",
    "forget_program",
    "choose",
    "open_folder",
    "open_releases",
    "set_theme",
    "watch_drops",
];

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))?;
    Ok(())
}
