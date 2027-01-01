//! The command line of benchrack.

use benchrack_core::tool::Tool;

pub const HELP: &str = "\
Usage: benchrack [--tool NAME] [--check]

  --tool NAME  open a window for one tool: crashdummy, argbreak,
               whatgrew or redtape
  --check      open the window, say which tools were found, and close it again
  --version    print the version
  --help       print this text

A copy of this program called like a tool with -gui at the end, for example
crashdummy-gui, opens the window of that tool.";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Open { only: Option<Tool>, check: bool },
    Version,
    Help,
}

/// `program` is the file name of this program without its ending.
pub fn read(program: &str, args: &[String]) -> Result<Action, String> {
    let mut only = program.strip_suffix("-gui").and_then(Tool::from_name);
    let mut check = false;
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--tool" => only = Some(tool(args.next().map(String::as_str))?),
            "--check" => check = true,
            "--version" | "-V" => return Ok(Action::Version),
            "--help" | "-h" => return Ok(Action::Help),
            other => match other.strip_prefix("--tool=") {
                Some(name) => only = Some(tool(Some(name))?),
                None => return Err(format!("unknown argument '{other}'")),
            },
        }
    }
    Ok(Action::Open { only, check })
}

fn tool(name: Option<&str>) -> Result<Tool, String> {
    let name = name.ok_or("--tool needs a name: crashdummy, argbreak, whatgrew or redtape")?;
    Tool::from_name(name)
        .ok_or_else(|| format!("unknown tool '{name}', expected crashdummy, argbreak, whatgrew or redtape"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(program: &str, args: &[&str]) -> Result<Action, String> {
        read(program, &args.iter().map(|a| (*a).to_owned()).collect::<Vec<_>>())
    }

    #[test]
    fn a_tool_can_be_named_in_three_ways() {
        let crash = Ok(Action::Open { only: Some(Tool::Crashdummy), check: false });
        assert_eq!(run("benchrack", &["--tool", "crashdummy"]), crash);
        assert_eq!(run("benchrack", &["--tool=crashdummy"]), crash);
        assert_eq!(run("crashdummy-gui", &[]), crash);
        assert_eq!(run("benchrack", &[]), Ok(Action::Open { only: None, check: false }));
    }

    #[test]
    fn the_command_line_wins_over_the_file_name() {
        let argbreak = Ok(Action::Open { only: Some(Tool::Argbreak), check: true });
        assert_eq!(run("whatgrew-gui", &["--tool", "argbreak", "--check"]), argbreak);
    }

    #[test]
    fn mistakes_are_named() {
        assert!(run("benchrack", &["--tool"]).unwrap_err().contains("needs a name"));
        assert!(run("benchrack", &["--tool", "rm"]).unwrap_err().contains("'rm'"));
        assert!(run("benchrack", &["file.txt"]).unwrap_err().contains("'file.txt'"));
        assert_eq!(run("benchrack", &["--version"]), Ok(Action::Version));
    }
}
