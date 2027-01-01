//! Where the program of a tool is.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::tool::Tool;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Origin {
    /// Picked by the user.
    Chosen,
    /// Came with benchrack.
    Bundled,
    /// Installed on this computer.
    Path,
}

/// The places to look at, in this order.
#[derive(Debug, Clone, Default)]
pub struct Places {
    pub chosen: Option<PathBuf>,
    pub bundled: Vec<PathBuf>,
    pub path: Vec<PathBuf>,
}

impl Places {
    /// Takes the folders of a `PATH` variable. Relative ones are left out: they would
    /// depend on the folder in which benchrack was started.
    pub fn with_path(mut self, path: Option<&OsStr>) -> Places {
        self.path =
            path.map(std::env::split_paths).into_iter().flatten().filter(|p| p.is_absolute()).collect();
        self
    }

    pub fn find(&self, tool: Tool) -> Option<(PathBuf, Origin)> {
        if let Some(chosen) = self.chosen.as_ref().filter(|path| is_program(path)) {
            return Some((chosen.clone(), Origin::Chosen));
        }
        let file = tool.file_name();
        let search = |folders: &[PathBuf]| folders.iter().map(|f| f.join(&file)).find(|p| is_program(p));
        let bundled = search(&self.bundled).map(|path| (path, Origin::Bundled));
        bundled.or_else(|| search(&self.path).map(|path| (path, Origin::Path)))
    }
}

#[cfg(unix)]
fn is_program(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata().is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
}

#[cfg(windows)]
fn is_program(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")) && path.is_file()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn program(folder: &Path, name: &str) -> PathBuf {
        std::fs::create_dir_all(folder).unwrap();
        let path = folder.join(name);
        std::fs::write(&path, "").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        path
    }

    #[test]
    fn a_chosen_program_wins_then_the_bundled_one() {
        let dir = tempfile::tempdir().unwrap();
        let file = Tool::Argbreak.file_name();
        let chosen = program(&dir.path().join("mine"), &format!("other{}", std::env::consts::EXE_SUFFIX));
        let bundled = program(&dir.path().join("tools"), &file);
        let installed = program(&dir.path().join("bin"), &file);
        let path = std::env::join_paths([dir.path().join("empty"), dir.path().join("bin")]).unwrap();
        let mut places =
            Places { chosen: Some(chosen.clone()), bundled: vec![dir.path().join("tools")], path: vec![] }
                .with_path(Some(&path));

        assert_eq!(places.find(Tool::Argbreak), Some((chosen.clone(), Origin::Chosen)));
        std::fs::remove_file(chosen).unwrap();
        assert_eq!(places.find(Tool::Argbreak), Some((bundled, Origin::Bundled)));
        places.bundled.clear();
        assert_eq!(places.find(Tool::Argbreak), Some((installed, Origin::Path)));
        assert_eq!(places.find(Tool::Whatgrew), None);
    }

    #[test]
    fn relative_folders_and_plain_files_do_not_count() {
        let places = Places::default().with_path(Some(OsStr::new("bin")));
        assert!(places.path.is_empty());
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(Tool::Whatgrew.file_name())).unwrap();
        let places = Places { bundled: vec![dir.path().to_owned()], ..Places::default() };
        assert_eq!(places.find(Tool::Whatgrew), None);
    }
}
