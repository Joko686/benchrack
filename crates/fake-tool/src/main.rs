//! Behaves like one of the tools, well or badly. The file `<program>.does` next to the
//! program says how, one word per line.

use std::io::Write;
use std::process::{Command, ExitCode, Stdio};
use std::time::Duration;

fn main() -> ExitCode {
    let Ok(own) = std::env::current_exe() else { return ExitCode::from(90) };
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(file) = args.first().and_then(|a| a.strip_prefix("--touch=")) {
        // The child that must not outlive the tool: it writes as long as it lives.
        loop {
            let _ = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(file)
                .and_then(|mut file| file.write_all(b"x"));
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    let does = std::fs::read_to_string(own.with_extension("does")).unwrap_or_default();
    let does = |word: &str| does.lines().any(|line| line.trim() == word);
    let name = own.file_stem().and_then(|n| n.to_str()).unwrap_or("fake").to_owned();

    if args.iter().any(|a| a == "--version") {
        if does("silent") {
            return ExitCode::SUCCESS;
        }
        let version = if does("ancient") {
            "0.0.1"
        } else if does("future") {
            "1.0.0"
        } else {
            "0.1.0"
        };
        println!("{name} {version}");
        return ExitCode::SUCCESS;
    }
    if args.iter().any(|a| a == "--help") {
        println!("Usage: {name}\n  --json");
        if !does("no-progress") {
            println!("  --progress <FORMAT>");
        }
        return ExitCode::SUCCESS;
    }

    eprintln!("{name}: \u{1b}[33ma warning\u{1b}[0m");
    eprintln!(r#"{{"event":"started","name":"{name}","done":0,"total":2,"message":"begins"}}"#);
    eprintln!(r#"{{"event":"step","name":"one","done":1,"total":2,"message":"One","verdict":"pass"}}"#);
    if does("leaves-child") || does("hangs") {
        let file = own.with_extension("alive");
        let child = Command::new(&own)
            .arg(format!("--touch={}", file.display()))
            .stdin(Stdio::null())
            // The child keeps our pipes open on purpose.
            .spawn();
        if child.is_err() {
            return ExitCode::from(91);
        }
        while !file.exists() {
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    if does("hangs") {
        eprintln!(r#"{{"event":"step","name":"stuck","done":1,"total":2,"message":"Stuck"}}"#);
        std::thread::sleep(Duration::from_secs(120));
    }
    if does("fails") {
        eprintln!("{name}: cannot do that");
        return ExitCode::from(2);
    }
    if does("other-schema") {
        println!(r#"{{"schema":2}}"#);
        return ExitCode::SUCCESS;
    }
    if does("cut") {
        print!(r#"{{"schema":1,"args":["#);
        return ExitCode::SUCCESS;
    }
    eprintln!(r#"{{"event":"finished","name":"{name}","done":2,"total":2,"message":"ends"}}"#);
    let quoted: Vec<String> =
        args.iter().map(|a| format!("\"{}\"", a.replace('\\', "\\\\").replace('"', "\\\""))).collect();
    println!(r#"{{"schema":1,"args":[{}]}}"#, quoted.join(","));
    // As crashdummy does after a failed check.
    ExitCode::from(1)
}
