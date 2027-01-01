//! The lines that a tool writes to standard error with `--progress json`.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Longer texts are cut. They are only shown, never evaluated.
const MAX_TEXT: usize = 2000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Progress {
    pub event: Event,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub done: u64,
    #[serde(default)]
    pub total: Option<u64>,
    #[serde(default)]
    pub message: String,
    /// How a check ended. Only crashdummy knows that before the report.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verdict: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Event {
    Started,
    Step,
    Finished,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Line {
    Progress(Progress),
    /// A warning or an error for the user.
    Text(String),
}

/// Reads one line. `None` if there is nothing to show.
pub fn read(line: &str) -> Option<Line> {
    let line = line.trim();
    if line.starts_with('{')
        && let Ok(mut progress) = serde_json::from_str::<Progress>(line)
    {
        progress.name = printable(&progress.name);
        progress.message = printable(&progress.message);
        return Some(Line::Progress(progress));
    }
    let text = printable(line);
    (!text.is_empty()).then_some(Line::Text(text))
}

/// Takes control characters out of all texts of a report.
pub fn clean(report: &mut Value) {
    match report {
        Value::String(text) => {
            if text.chars().any(|c| c.is_control() || reorders(c)) {
                *text = without_controls(text, usize::MAX);
            }
        }
        Value::Array(list) => list.iter_mut().for_each(clean),
        Value::Object(fields) => fields.values_mut().for_each(clean),
        _ => {}
    }
}

/// Without colour sequences and other control characters, and not endlessly long.
pub fn printable(text: &str) -> String {
    without_controls(text, MAX_TEXT)
}

fn without_controls(text: &str, most: usize) -> String {
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    let mut count = 0;
    while let Some(c) = chars.next() {
        if count == most {
            out.push('…');
            break;
        }
        if c == '\u{1b}' {
            // `ESC [ ... letter` is a colour or cursor sequence.
            if chars.next_if_eq(&'[').is_some() {
                while chars.next_if(|c| !('@'..='~').contains(c)).is_some() {}
                chars.next();
            }
            continue;
        }
        if c == '\t' || c == '\n' {
            out.push(' ');
        } else if !c.is_control() && !reorders(c) {
            out.push(c);
        } else {
            continue;
        }
        count += 1;
    }
    out.trim_end().to_owned()
}

/// Characters that change the direction of the text around them and can make a file name
/// look like another one.
fn reorders(c: char) -> bool {
    matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn progress(line: &str) -> Progress {
        match read(line) {
            Some(Line::Progress(progress)) => progress,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_report_is_cleaned_at_every_depth() {
        let long = "x".repeat(MAX_TEXT + 10);
        let mut report = serde_json::json!({
            "schema": 1, "name": "a\u{1b}[31mb", "long": format!("{long}\u{7}"),
            "list": [{"path": "gnp\u{202e}exe", "line": "one\ntwo", "same": " ü "}, null, true],
        });
        clean(&mut report);
        let expected = serde_json::json!({
            "schema": 1, "name": "ab", "long": long,
            "list": [{"path": "gnpexe", "line": "one two", "same": " ü "}, null, true],
        });
        assert_eq!(report, expected);
    }

    #[test]
    fn a_line_of_the_contract() {
        let p = progress(
            r#"{"event":"step","name":"run-twice","done":3,"total":16,"message":"Run twice in a row"}"#,
        );
        assert_eq!((p.event, p.name.as_str(), p.done, p.total), (Event::Step, "run-twice", 3, Some(16)));
        assert_eq!(p.verdict, None);
    }

    #[test]
    fn unknown_fields_and_missing_optional_ones_are_fine() {
        let p = progress(r#"{"event":"started","total":null,"future":[1]}"#);
        assert_eq!((p.event, p.total, p.message.as_str()), (Event::Started, None, ""));
        assert_eq!(progress(r#"{"event":"step","verdict":"fail"}"#).verdict.as_deref(), Some("fail"));
    }

    #[test]
    fn other_lines_are_text() {
        assert_eq!(
            read("whatgrew: cannot read C:\\x\r\n"),
            Some(Line::Text("whatgrew: cannot read C:\\x".into()))
        );
        for odd in ["{broken", r#"{"event":"exploded"}"#, r#"{"event":"step","done":-1}"#] {
            assert_eq!(read(odd), Some(Line::Text(odd.into())));
        }
        assert_eq!(read("  \r\n"), None);
    }

    #[test]
    fn control_characters_are_removed() {
        assert_eq!(printable("\u{1b}[1;31mred\u{1b}[0m\u{7}\ttext\u{202e}gpj.exe"), "red textgpj.exe");
        assert_eq!(printable("\u{1b}"), "");
        assert_eq!(printable(&"x".repeat(5000)).chars().count(), MAX_TEXT + 1);
    }
}
