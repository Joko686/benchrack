//! What whatgrew already knows about a folder.

use std::ffi::OsString;
use std::path::Path;

use serde_json::Value;

use crate::probe::ask;
use crate::run::Cancel;

/// The number of files in the newest snapshot of this folder. It tells roughly how far
/// the next scan is.
pub fn files(program: &Path, folder: &Path, cancel: &Cancel) -> Option<u64> {
    let args: [OsString; 3] = ["list".into(), "--json".into(), folder.into()];
    newest(&ask(program, &args, cancel).ok()?)
}

fn newest(list: &str) -> Option<u64> {
    let list: Value = serde_json::from_str(list).ok()?;
    list.as_array()?.last()?.get("files")?.as_u64().filter(|files| *files > 0)
}

#[cfg(test)]
mod tests {
    use super::newest;

    #[test]
    fn the_last_entry_counts() {
        assert_eq!(newest(r#"[{"files":714},{"files":4025}]"#), Some(4025));
        for none in ["", "[]", "{}", r#"[{"files":0}]"#, r#"[{"files":"many"}]"#] {
            assert_eq!(newest(none), None, "{none}");
        }
    }
}
