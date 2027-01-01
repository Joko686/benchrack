//! The folders in which crashdummy keeps what belongs to a failure.

use std::path::{Path, PathBuf};
use std::{fs, io};

use serde_json::Value;

use crate::request::Own;

/// How many runs are kept. Each one can hold a copy of the tested folder.
const KEEP: usize = 5;
const PREFIX: &str = "run-";

/// Prepares the folders for a test below `own`.
pub fn folders(own: &Path) -> io::Result<Own> {
    let empty = own.join("empty");
    fs::create_dir_all(&empty)?;
    Ok(Own { bundle: next(&own.join("failures"))?, empty })
}

/// Names a folder for the next run and removes those of old runs. crashdummy creates it
/// itself, and only if something fails.
fn next(parent: &Path) -> io::Result<PathBuf> {
    fs::create_dir_all(parent)?;
    let mut runs: Vec<u64> = fs::read_dir(parent)?.filter_map(|entry| number(&entry.ok()?.path())).collect();
    runs.sort_unstable();
    let next = runs.last().map_or(1, |last| last.saturating_add(1));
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

/// Adds the field `folder` to each finding that has one. crashdummy calls them
/// `<check>-<number>` and does not mention them in its report.
pub fn name_folders(report: &mut Value, bundle: &Path) {
    let Some(checks) = report.get_mut("checks").and_then(Value::as_array_mut) else { return };
    for check in checks {
        let Some(id) = check.get("id").and_then(Value::as_str).filter(|id| is_plain(id)).map(str::to_owned)
        else {
            continue;
        };
        let Some(findings) = check.get_mut("findings").and_then(Value::as_array_mut) else { continue };
        for (index, finding) in findings.iter_mut().enumerate() {
            let folder = bundle.join(format!("{id}-{}", index + 1));
            if let Some(finding) = finding.as_object_mut()
                && folder.is_dir()
            {
                finding.insert("folder".into(), folder.display().to_string().into());
            }
        }
    }
}

/// An id such as `../..` would lead somewhere else.
fn is_plain(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_the_last_runs_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().join("failures");
        for number in 1..=12 {
            let folder = next(&parent).unwrap();
            assert_eq!(folder, parent.join(format!("run-{number}")));
            fs::create_dir(folder).unwrap();
        }
        fs::create_dir(parent.join("mine")).unwrap();
        next(&parent).unwrap();
        let mut left: Vec<_> =
            fs::read_dir(&parent).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, ["mine", "run-10", "run-11", "run-12", "run-9"]);
    }

    #[test]
    fn findings_get_the_folder_that_is_there() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("read-only-2")).unwrap();
        fs::create_dir(dir.path().join("x")).unwrap();
        let mut report = json!({"checks": [
            {"id": "read-only", "findings": [{"summary": "a"}, {"summary": "b"}]},
            {"id": "x/../read-only", "findings": [{}, {}]},
            {"id": "odd", "findings": 3},
        ]});
        name_folders(&mut report, dir.path());
        assert_eq!(report["checks"][0]["findings"][0].get("folder"), None);
        let folder = dir.path().join("read-only-2").display().to_string();
        assert_eq!(report["checks"][0]["findings"][1]["folder"], folder);
        assert_eq!(report["checks"][1]["findings"][1].get("folder"), None);
        name_folders(&mut json!([1]), dir.path());
    }
}
