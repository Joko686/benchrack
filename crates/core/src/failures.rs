//! The folders in which crashdummy keeps what belongs to a failure.

use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use std::{fs, io};

use crate::request::Own;

/// How many runs are kept. Each one can hold a copy of the tested folder.
const KEEP: usize = 5;
const PREFIX: &str = "run-";

/// Prepares the folders for a test below `own`.
pub fn folders(own: &Path) -> io::Result<Own> {
    let empty = own.join("empty");
    fs::create_dir_all(&empty)?;
    Ok(Own { bundle: next(&parent(own), now())?, empty })
}

fn parent(own: &Path) -> PathBuf {
    own.join("failures")
}

/// Is this a folder of a failure below `own`? The path comes from a report, and opening
/// something else could start a program or ask another computer.
pub fn is_one(own: &Path, path: &Path) -> bool {
    let parent = parent(own);
    let Ok(real) = parent.canonicalize() else { return false };
    let named_inside = (path.starts_with(&parent) || path.starts_with(&real))
        && !path.components().any(|part| part == Component::ParentDir);
    // Looked at only now, because that alone would already ask another computer.
    named_inside
        && path.canonicalize().is_ok_and(|path| {
            path.is_dir() && path.strip_prefix(&real).is_ok_and(|rest| !is_app(rest)) && path != real
        })
}

/// On macOS a program is a folder.
fn is_app(path: &Path) -> bool {
    cfg!(target_os = "macos")
        && path.components().any(|part| {
            Path::new(part.as_os_str()).extension().is_some_and(|e| e.eq_ignore_ascii_case("app"))
        })
}

/// The time as a number, so that two windows do not choose the same folder.
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_secs())
}

/// Names a folder for the next run and removes those of old runs. crashdummy creates it
/// itself, and only if something fails.
fn next(parent: &Path, least: u64) -> io::Result<PathBuf> {
    fs::create_dir_all(parent)?;
    let mut runs: Vec<u64> = fs::read_dir(parent)?.filter_map(|entry| number(&entry.ok()?.path())).collect();
    runs.sort_unstable();
    let next = runs.last().map_or(least, |last| last.saturating_add(1).max(least));
    let old = runs.len().saturating_sub(KEEP - 1);
    for run in runs.iter().take(old) {
        // It may be open in another program. Then it is removed next time.
        let _ = fs::remove_dir_all(parent.join(format!("{PREFIX}{run}")));
    }
    Ok(parent.join(format!("{PREFIX}{next}")))
}

fn number(path: &Path) -> Option<u64> {
    path.file_name()?.to_str()?.strip_prefix(PREFIX)?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_last_runs_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().join("failures");
        for number in 1..=12 {
            let folder = next(&parent, 1).unwrap();
            assert_eq!(folder, parent.join(format!("run-{number}")));
            fs::create_dir(folder).unwrap();
        }
        fs::create_dir(parent.join("mine")).unwrap();
        assert_eq!(next(&parent, 900).unwrap(), parent.join("run-900"));
        let mut left: Vec<_> =
            fs::read_dir(&parent).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, ["mine", "run-10", "run-11", "run-12", "run-9"]);
    }

    #[test]
    fn only_folders_of_failures_are_opened() {
        let dir = tempfile::tempdir().unwrap();
        let bundle = folders(dir.path()).unwrap().bundle;
        let folder = bundle.join("kill-1");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("note.txt"), "").unwrap();
        assert!(is_one(dir.path(), &folder));
        assert!(is_one(dir.path(), &folder.canonicalize().unwrap()));
        for other in [
            dir.path().to_owned(),
            dir.path().join("failures"),
            dir.path().join("empty"),
            bundle.join("..").join("..").join("empty"),
            folder.join("note.txt"),
            bundle.join("missing"),
            PathBuf::from(r"\\server\share"),
        ] {
            assert!(!is_one(dir.path(), &other), "{}", other.display());
        }
    }
}
