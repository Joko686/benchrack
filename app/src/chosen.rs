//! Remembers which programs the user picked by hand.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::{fs, io};

use benchrack_core::tool::Tool;

#[derive(Debug, Default)]
pub struct Chosen {
    file: Option<PathBuf>,
    programs: BTreeMap<Tool, PathBuf>,
}

impl Chosen {
    /// A missing or damaged file counts as an empty one.
    pub fn load(file: Option<PathBuf>) -> Chosen {
        let programs = file
            .as_deref()
            .and_then(|file| fs::read(file).ok())
            .and_then(|text| serde_json::from_slice(&text).ok())
            .unwrap_or_default();
        Chosen { file, programs }
    }

    pub fn get(&self, tool: Tool) -> Option<&Path> {
        self.programs.get(&tool).map(PathBuf::as_path)
    }

    pub fn set(&mut self, tool: Tool, program: PathBuf) -> io::Result<()> {
        self.programs.insert(tool, program);
        self.save()
    }

    pub fn forget(&mut self, tool: Tool) -> io::Result<()> {
        self.programs.remove(&tool);
        self.save()
    }

    fn save(&self) -> io::Result<()> {
        let Some(file) = &self.file else { return Ok(()) };
        if let Some(folder) = file.parent() {
            fs::create_dir_all(folder)?;
        }
        // Written next to the old file first, so that a crash cannot leave half a file.
        let new = file.with_extension("new");
        fs::write(&new, serde_json::to_vec_pretty(&self.programs)?)?;
        fs::rename(new, file)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn choices_survive_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("config").join("programs.json");
        let mut chosen = Chosen::load(Some(file.clone()));
        assert_eq!(chosen.get(Tool::Argbreak), None);
        chosen.set(Tool::Argbreak, "/opt/argbreak".into()).unwrap();
        chosen.set(Tool::Argbreak, "/opt/new/argbreak".into()).unwrap();
        let again = Chosen::load(Some(file.clone()));
        assert_eq!(again.get(Tool::Argbreak), Some(Path::new("/opt/new/argbreak")));
        assert_eq!(again.get(Tool::Whatgrew), None);

        chosen.forget(Tool::Argbreak).unwrap();
        assert_eq!(Chosen::load(Some(file.clone())).get(Tool::Argbreak), None);

        fs::write(&file, "{broken").unwrap();
        assert_eq!(Chosen::load(Some(file)).get(Tool::Argbreak), None);
    }
}
