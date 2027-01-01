//! Splits a typed command into its arguments. No shell is involved: pipes, variables
//! and wildcards stay plain text.

/// Splits at blanks outside of quotes. A backslash is an ordinary character, because it
/// separates the parts of a Windows path.
pub fn split(line: &str) -> Result<Vec<String>, String> {
    let mut words = Vec::new();
    let mut word: Option<String> = None;
    let mut quote = None;
    for c in line.chars() {
        match quote {
            Some(open) if c == open => quote = None,
            Some(_) => word.get_or_insert_default().push(c),
            None if c == '"' || c == '\'' => {
                quote = Some(c);
                word.get_or_insert_default();
            }
            None if c.is_whitespace() => words.extend(word.take()),
            None => word.get_or_insert_default().push(c),
        }
    }
    if let Some(open) = quote {
        return Err(format!("The command has an opening {open} without a closing one."));
    }
    words.extend(word);
    Ok(words)
}

#[cfg(test)]
mod tests {
    use super::split;

    #[test]
    fn blanks_separate_words() {
        assert_eq!(split("  python   convert.py\tin.csv ").unwrap(), ["python", "convert.py", "in.csv"]);
        assert!(split("   ").unwrap().is_empty());
    }

    #[test]
    fn quotes_keep_blanks_and_empty_words() {
        assert_eq!(
            split(r#""C:\Program Files\a.exe" 'x y' """#).unwrap(),
            [r"C:\Program Files\a.exe", "x y", ""]
        );
        assert_eq!(split(r#"--name="a b""#).unwrap(), ["--name=a b"]);
    }

    #[test]
    fn backslashes_are_kept() {
        assert_eq!(split(r"C:\tools\new.exe \n").unwrap(), [r"C:\tools\new.exe", r"\n"]);
    }

    #[test]
    fn shell_characters_mean_nothing() {
        assert_eq!(
            split("a; rm -rf $HOME | b && c").unwrap(),
            ["a;", "rm", "-rf", "$HOME", "|", "b", "&&", "c"]
        );
    }

    #[test]
    fn an_open_quote_is_an_error() {
        assert!(split(r#"tool "half"#).unwrap_err().contains('"'));
        assert!(split("it's").is_err());
    }
}
