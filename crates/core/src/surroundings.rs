//! The environment variables that the tools get. It should be the one of a terminal,
//! whichever way benchrack was started.

use std::ffi::{OsStr, OsString};
use std::process::Command;
use std::sync::OnceLock;

/// What differs from our own environment. `None` removes a variable.
type Changes = Vec<(OsString, Option<OsString>)>;

fn changes() -> &'static Changes {
    static CHANGES: OnceLock<Changes> = OnceLock::new();
    CHANGES.get_or_init(platform::changes)
}

/// The folders in which programs are looked up.
pub fn path() -> Option<OsString> {
    match changes().iter().find(|(name, _)| name == "PATH") {
        Some((_, path)) => path.clone(),
        None => std::env::var_os("PATH"),
    }
}

pub(crate) fn apply(command: &mut Command) {
    apply_changes(command, changes());
}

fn apply_changes(command: &mut Command, changes: &Changes) {
    for (name, value) in changes {
        match value {
            Some(value) => command.env(name, value),
            None => command.env_remove(name),
        };
    }
}

/// `first` and then what is only in `second`.
#[cfg_attr(windows, allow(dead_code))]
fn joined(first: &OsStr, second: &OsStr) -> Option<OsString> {
    let mut all: Vec<_> = Vec::new();
    for folder in std::env::split_paths(first).chain(std::env::split_paths(second)) {
        if !folder.as_os_str().is_empty() && !all.contains(&folder) {
            all.push(folder);
        }
    }
    std::env::join_paths(all).ok()
}

#[cfg(windows)]
mod platform {
    /// The desktop and a terminal have the same environment.
    pub fn changes() -> super::Changes {
        Vec::new()
    }
}

#[cfg(unix)]
mod platform {
    use std::ffi::{OsStr, OsString};
    use std::io::IsTerminal;
    use std::path::Path;
    use std::time::Duration;

    use super::{Changes, apply_changes, joined};
    use crate::probe::ask_within;
    use crate::run::Cancel;

    /// Files like `.zshrc` can do a lot, but the window should not wait forever for them.
    const PATIENCE: Duration = Duration::from_secs(5);

    pub fn changes() -> Changes {
        let mut changes = match std::env::var_os("APPDIR") {
            Some(image) => without_image(std::env::vars_os(), Path::new(&image)),
            None => Changes::new(),
        };
        // Started from a terminal, the search path is already the right one.
        if !std::io::stdin().is_terminal()
            && let Some(shell) = std::env::var_os("SHELL").filter(|shell| Path::new(shell).is_absolute())
            && let Some(found) = path_of(&shell, &changes)
        {
            let own = changes.iter().position(|(name, _)| name == "PATH").map(|at| changes.remove(at).1);
            let own = own.unwrap_or_else(|| std::env::var_os("PATH")).unwrap_or_default();
            if let Some(path) = joined(&found, &own) {
                changes.push(("PATH".into(), Some(path)));
            }
        }
        changes
    }

    /// The `PATH` of a login shell. The desktop of macOS starts programs with a short one,
    /// in which Homebrew, pyenv and the like are missing.
    fn path_of(shell: &OsStr, changes: &Changes) -> Option<OsString> {
        let args: [OsString; 4] = ["-l".into(), "-i".into(), "-c".into(), "/usr/bin/env".into()];
        let mut command = crate::run::plain_command(Path::new(shell), &args);
        apply_changes(&mut command, changes);
        let text = ask_within(&mut command, PATIENCE, &Cancel::default()).ok()?;
        text.lines().rev().find_map(|line| line.strip_prefix("PATH=/")).map(|rest| format!("/{rest}").into())
    }

    /// An AppImage points programs to the libraries and the Python folder inside of it.
    /// That is meant for benchrack alone. A Python of the system would not even start.
    pub(super) fn without_image(
        variables: impl Iterator<Item = (OsString, OsString)>,
        image: &Path,
    ) -> Changes {
        let mut changes = Changes::new();
        for (name, value) in variables {
            let only_for_us =
                ["APPDIR", "APPIMAGE", "ARGV0", "OWD", "GDK_BACKEND", "GTK_THEME", "PYTHONDONTWRITEBYTECODE"];
            if only_for_us.iter().any(|known| name == *known) {
                changes.push((name, None));
                continue;
            }
            if !std::env::split_paths(&value).any(|path| path.starts_with(image)) {
                continue;
            }
            let rest: Vec<_> = std::env::split_paths(&value)
                .filter(|path| !path.as_os_str().is_empty() && !path.starts_with(image))
                .collect();
            let rest = if rest.is_empty() { None } else { std::env::join_paths(rest).ok() };
            changes.push((name, rest));
        }
        changes
    }
}

#[cfg(test)]
mod tests {
    #[cfg(unix)]
    use super::*;

    #[test]
    #[cfg(unix)]
    fn what_an_image_sets_is_taken_back() {
        let image = std::path::Path::new("/tmp/.mount_bench");
        let variables = [
            ("PYTHONHOME", "/tmp/.mount_bench/usr/"),
            ("LD_LIBRARY_PATH", "/tmp/.mount_bench/usr/lib/:/opt/lib:"),
            ("PATH", "/tmp/.mount_bench/usr/bin/:/usr/local/bin:/usr/bin"),
            ("APPDIR", "/tmp/.mount_bench"),
            ("HOME", "/home/ada"),
            ("OTHER", "/tmp/.mount_benchmark"),
        ];
        let changes =
            platform::without_image(variables.iter().map(|(n, v)| ((*n).into(), (*v).into())), image);
        let expected: Changes = vec![
            ("PYTHONHOME".into(), None),
            ("LD_LIBRARY_PATH".into(), Some("/opt/lib".into())),
            ("PATH".into(), Some("/usr/local/bin:/usr/bin".into())),
            ("APPDIR".into(), None),
        ];
        assert_eq!(changes, expected);
    }

    #[test]
    #[cfg(unix)]
    fn search_paths_are_joined_without_repeating() {
        let path = joined(OsStr::new("/opt/homebrew/bin:/usr/bin"), OsStr::new("/usr/bin::/bin"));
        assert_eq!(path.unwrap(), "/opt/homebrew/bin:/usr/bin:/bin");
    }
}
