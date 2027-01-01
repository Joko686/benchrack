//! The tools that benchrack can start.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tool {
    Crashdummy,
    Argbreak,
    Whatgrew,
    Redtape,
}

impl Tool {
    pub const ALL: [Tool; 4] = [Tool::Crashdummy, Tool::Argbreak, Tool::Whatgrew, Tool::Redtape];

    /// Name of the program, without `.exe`.
    pub fn name(self) -> &'static str {
        match self {
            Tool::Crashdummy => "crashdummy",
            Tool::Argbreak => "argbreak",
            Tool::Whatgrew => "whatgrew",
            Tool::Redtape => "redtape",
        }
    }

    pub fn from_name(name: &str) -> Option<Tool> {
        Tool::ALL.into_iter().find(|tool| tool.name().eq_ignore_ascii_case(name))
    }

    pub fn file_name(self) -> String {
        format!("{}{}", self.name(), std::env::consts::EXE_SUFFIX)
    }

    /// The oldest version whose reports benchrack can read.
    pub fn oldest(self) -> Version {
        Version { major: 0, minor: 1, patch: 0 }
    }

    /// The first version that may have changed its reports.
    pub fn too_new(self) -> Version {
        Version { major: 1, minor: 0, patch: 0 }
    }

    pub fn fits(self, version: Version) -> bool {
        self.oldest() <= version && version < self.too_new()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version {
    pub major: u32,
    pub minor: u32,
    pub patch: u32,
}

impl Version {
    /// Reads `0.2.0`, also with an ending such as `-beta.1`, which is ignored.
    pub fn parse(text: &str) -> Option<Version> {
        let plain = text.trim().split(['-', '+']).next()?;
        let mut parts = plain.split('.').map(|part| part.parse::<u32>().ok());
        let version = Version { major: parts.next()??, minor: parts.next()??, patch: parts.next()?? };
        parts.next().is_none().then_some(version)
    }
}

impl std::fmt::Display for Version {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)
    }
}

impl Serialize for Version {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_are_read_and_ordered() {
        let v = |text| Version::parse(text).unwrap();
        assert!(v("0.1.0") < v("0.2.0") && v("0.9.9") < v("0.10.0"));
        assert_eq!(v("0.2.0-beta.1"), v("0.2.0"));
        assert_eq!(v(" 1.2.3+build \n").to_string(), "1.2.3");
        for bad in ["", "1", "1.2", "1.2.3.4", "a.b.c", "1.-2.3", "99999999999.0.0"] {
            assert_eq!(Version::parse(bad), None, "{bad}");
        }
    }

    #[test]
    fn versions_outside_the_range_do_not_fit() {
        for tool in Tool::ALL {
            assert!(!tool.fits(Version { major: 0, minor: 0, patch: 9 }));
            assert!(tool.fits(tool.oldest()));
            assert!(!tool.fits(tool.too_new()));
        }
    }

    #[test]
    fn tools_are_found_by_name() {
        assert_eq!(Tool::from_name("Whatgrew"), Some(Tool::Whatgrew));
        assert_eq!(Tool::from_name("redtapes"), None);
    }
}
