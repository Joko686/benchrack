//! Behaves like one of the tools, well or badly. The file `<program>.does` next to the
//! program says how, one word per line.

use std::io::Write;
use std::process::{Command, ExitCode, Stdio};
use std::time::Duration;

fn main() -> ExitCode {
    let Ok(own) = std::env::current_exe() else { return ExitCode::from(90) };
    let args: Vec<String> = std::env::args().skip(1).collect();
    #[cfg(windows)]
    if let [first, process] = args.as_slice()
        && first == benchrack_core::process::INTERRUPT
    {
        let sent = process.parse().is_ok_and(benchrack_core::process::interrupt);
        return ExitCode::from(u8::from(!sent));
    }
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
        if does("mute") {
            std::thread::sleep(Duration::from_secs(60));
        }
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
        if name == "redtape" {
            println!("{version}");
        } else {
            println!("{name} {version}");
        }
        return ExitCode::SUCCESS;
    }
    if args.iter().any(|a| a == "--help") {
        let command = args.first().filter(|first| *first == "check").map_or("", |_| " check");
        println!("Usage: {name}{command}\n  --json");
        if !does("no-progress") {
            println!("  --progress <FORMAT>");
        }
        return ExitCode::SUCCESS;
    }

    if args.first().is_some_and(|first| first == "update") {
        if does("refuses") {
            eprintln!("{name}: nothing was written, because a command failed");
            return ExitCode::from(1);
        }
        println!("wrote README.md");
        let _ = std::fs::write(own.with_extension("updated"), args.join(" "));
        return ExitCode::SUCCESS;
    }

    eprintln!("{name}: \u{1b}[33ma warning\u{1b}[0m");
    eprintln!(r#"{{"event":"started","name":"{name}","done":0,"total":2,"message":"begins"}}"#);
    eprintln!(r#"{{"event":"step","name":"one","done":1,"total":2,"message":"One","verdict":"pass"}}"#);
    if does("leaves-child") || does("dies") || does("hangs") {
        let file = own.with_extension("alive");
        let mut child = Command::new(&own);
        // The child keeps our pipes open on purpose.
        child.arg(format!("--touch={}", file.display())).stdin(Stdio::null());
        #[cfg(unix)]
        if does("dies") {
            // Like the programs that crashdummy tests.
            std::os::unix::process::CommandExt::process_group(&mut child, 0);
        }
        if child.spawn().is_err() {
            return ExitCode::from(91);
        }
        while !file.exists() {
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    if does("dies") {
        // Long enough to be seen with its child.
        std::thread::sleep(Duration::from_secs(4));
        return ExitCode::from(92);
    }
    if does("hangs") {
        let tidy = does("tidies-up");
        if tidy {
            stop::watch();
        }
        eprintln!(r#"{{"event":"step","name":"stuck","done":1,"total":2,"message":"Stuck"}}"#);
        for _ in 0..6000 {
            if tidy && stop::requested() {
                let _ = std::fs::write(own.with_extension("tidy"), "");
                return ExitCode::from(130);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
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
    let number = if name == "redtape" { "format" } else { "schema" };
    println!(r#"{{"{number}":1,"args":[{}]}}"#, quoted.join(","));
    // As crashdummy does after a failed check.
    ExitCode::from(1)
}

/// Notices a request to stop, as crashdummy does to remove its copies.
mod stop {
    use std::sync::atomic::{AtomicBool, Ordering};

    static STOP: AtomicBool = AtomicBool::new(false);

    pub fn requested() -> bool {
        STOP.load(Ordering::Relaxed)
    }

    #[cfg(windows)]
    pub fn watch() {
        unsafe extern "system" fn on_event(_: u32) -> i32 {
            STOP.store(true, Ordering::Relaxed);
            1
        }
        // SAFETY: the handler only stores to an atomic and lives as long as the program.
        unsafe {
            windows_sys::Win32::System::Console::SetConsoleCtrlHandler(Some(on_event), 1);
        }
    }

    #[cfg(unix)]
    pub fn watch() {
        extern "C" fn on_signal(_: libc::c_int) {
            STOP.store(true, Ordering::Relaxed);
        }
        // SAFETY: the handler only stores to an atomic, which is allowed in a signal handler.
        unsafe {
            libc::signal(libc::SIGTERM, on_signal as extern "C" fn(libc::c_int) as libc::sighandler_t);
        }
    }
}
