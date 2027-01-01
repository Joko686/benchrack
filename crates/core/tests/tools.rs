//! Finds and runs a stand-in for the real tools that behaves well or badly.

#![allow(clippy::unwrap_used, clippy::panic, clippy::indexing_slicing)]

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use benchrack_core::locate::{Origin, Places};
use benchrack_core::probe::{Ability, Status, probe};
use benchrack_core::progress::Event;
use benchrack_core::request::Call;
use benchrack_core::run::{Cancel, Outcome, run};
use benchrack_core::tool::Tool;

/// Cargo builds the program of another package only when asked to.
fn fake_tool() -> &'static Path {
    static PATH: OnceLock<PathBuf> = OnceLock::new();
    PATH.get_or_init(|| {
        let output = Command::new(env!("CARGO"))
            .args(["build", "--package", "fake-tool", "--message-format", "json"])
            .output()
            .unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        String::from_utf8(output.stdout)
            .unwrap()
            .lines()
            .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
            .find_map(|message| message["executable"].as_str().map(PathBuf::from))
            .unwrap()
    })
}

#[cfg(windows)]
fn put(program: &Path, there: &Path) {
    std::fs::copy(program, there).unwrap();
}

/// Linux does not start a program that is open for writing. With a copy it could be: another
/// test that starts a program at that moment hands the open file on to it.
#[cfg(unix)]
fn put(program: &Path, there: &Path) {
    std::fs::hard_link(program, there).unwrap();
}

struct Fake {
    dir: tempfile::TempDir,
    tool: Tool,
}

impl Fake {
    fn new(tool: Tool, does: &str) -> Fake {
        // Beside the original, because a link cannot lead to another disk.
        let dir = tempfile::tempdir_in(fake_tool().parent().unwrap()).unwrap();
        put(fake_tool(), &dir.path().join(tool.file_name()));
        let fake = Fake { dir, tool };
        std::fs::write(fake.path().with_extension("does"), does).unwrap();
        fake
    }

    fn path(&self) -> PathBuf {
        self.dir.path().join(self.tool.file_name())
    }

    fn probe(&self) -> Status {
        probe(
            self.tool,
            &Places { bundled: vec![self.dir.path().to_owned()], ..Places::default() },
            &Cancel::default(),
        )
    }

    fn run(&self, args: &[&str]) -> Outcome {
        let call = Call { first: None, args: args.iter().map(Into::into).collect(), folder: None };
        run(&self.path(), &call, &Cancel::default(), |_| {})
    }

    /// Is the child of the tool still writing?
    fn child_lives(&self) -> bool {
        let size = || std::fs::metadata(self.path().with_extension("alive")).unwrap().len();
        let before = size();
        std::thread::sleep(Duration::from_millis(300));
        size() != before
    }
}

fn failure(outcome: Outcome) -> (String, Vec<String>) {
    match outcome {
        Outcome::Failed { reason, notes, .. } => (reason, notes),
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_fitting_tool_is_ready() {
    let fake = Fake::new(Tool::Argbreak, "");
    match fake.probe() {
        Status::Ready { path, origin, version, can } => {
            assert_eq!((path, origin), (fake.path(), Origin::Bundled));
            assert_eq!(version.to_string(), "0.1.0");
            assert_eq!(can, [Ability::Progress]);
        }
        other => panic!("{other:?}"),
    }
    let old = Fake::new(Tool::Argbreak, "no-progress").probe();
    assert!(matches!(&old, Status::Ready { can, .. } if can.is_empty()), "{old:?}");
}

#[test]
fn a_missing_or_unsuitable_tool_is_explained() {
    assert_eq!(probe(Tool::Whatgrew, &Places::default(), &Cancel::default()), Status::Missing);
    for does in ["ancient", "future"] {
        let status = Fake::new(Tool::Whatgrew, does).probe();
        assert!(matches!(status, Status::Misfit { .. }), "{does}: {status:?}");
    }
    let status = Fake::new(Tool::Whatgrew, "silent").probe();
    assert!(matches!(&status, Status::Broken { reason, .. } if reason.contains("whatgrew")), "{status:?}");

    let fake = Fake::new(Tool::Whatgrew, "");
    // Removed before, as writing into a link would change the original.
    std::fs::remove_file(fake.path()).unwrap();
    std::fs::write(fake.path(), "not a program").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(fake.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    assert!(matches!(fake.probe(), Status::Broken { .. }));
}

#[test]
fn a_run_reports_progress_and_the_result() {
    let fake = Fake::new(Tool::Crashdummy, "");
    let args = ["--dir", r"C:\a b", "--", r#"say "hi" & del *"#, "$HOME", "ü"];
    let call = Call { first: None, args: args.iter().map(Into::into).collect(), folder: None };
    let mut seen = Vec::new();
    let outcome = run(&fake.path(), &call, &Cancel::default(), |p| seen.push((p.event, p.done, p.verdict)));
    let Outcome::Report { report, notes } = outcome else { panic!("{outcome:?}") };
    assert_eq!(report["args"], serde_json::json!(args));
    assert_eq!(notes, ["crashdummy: a warning"]);
    assert_eq!(
        seen,
        [(Event::Started, 0, None), (Event::Step, 1, Some("pass".into())), (Event::Finished, 2, None)]
    );
}

#[test]
fn failures_come_with_what_the_tool_said() {
    let (reason, notes) = failure(Fake::new(Tool::Argbreak, "fails").run(&[]));
    assert!(reason.contains("exit code 2"), "{reason}");
    assert_eq!(notes.last().unwrap(), "argbreak: cannot do that");

    let (reason, _) = failure(Fake::new(Tool::Argbreak, "cut").run(&[]));
    assert!(reason.contains("without a report"), "{reason}");

    let (reason, _) = failure(Fake::new(Tool::Argbreak, "other-schema").run(&[]));
    assert!(reason.contains("cannot read yet"), "{reason}");

    let call = Call { first: None, args: vec![], folder: None };
    let (reason, _) = failure(run(Path::new("/no/such/tool"), &call, &Cancel::default(), |_| {}));
    assert!(reason.contains("could not be started"), "{reason}");
}

#[test]
fn a_child_that_was_left_behind_does_not_block_the_result() {
    let fake = Fake::new(Tool::Crashdummy, "leaves-child");
    let started = Instant::now();
    assert!(matches!(fake.run(&[]), Outcome::Report { .. }));
    assert!(started.elapsed() < Duration::from_secs(20));
    assert!(!fake.child_lives());
}

#[test]
fn redtape_can_update_before_it_checks() {
    let fake = Fake::new(Tool::Redtape, "");
    assert!(matches!(fake.probe(), Status::Ready { can, .. } if can == [Ability::Progress]));
    let call =
        Call { first: Some(vec!["update".into(), "a b".into()]), args: vec!["check".into()], folder: None };
    let outcome = run(&fake.path(), &call, &Cancel::default(), |_| {});
    assert!(matches!(outcome, Outcome::Report { .. }), "{outcome:?}");
    let updated = fake.path().with_extension("updated");
    assert_eq!(std::fs::read_to_string(&updated).unwrap(), "update a b");

    let fake = Fake::new(Tool::Redtape, "refuses");
    let outcome = run(&fake.path(), &call, &Cancel::default(), |_| {});
    assert!(matches!(outcome, Outcome::Failed { unchanged: true, .. }), "{outcome:?}");
    let (reason, notes) = failure(outcome);
    assert_eq!(reason, "The README was not updated.");
    assert_eq!(notes, ["redtape: nothing was written, because a command failed"]);
}

#[test]
fn a_tool_that_dies_leaves_no_child() {
    let fake = Fake::new(Tool::Crashdummy, "dies");
    let (reason, _) = failure(fake.run(&[]));
    assert!(reason.contains("92"), "{reason}");
    assert!(!fake.child_lives());
}

#[test]
fn a_program_that_does_not_answer_can_be_left() {
    let fake = Fake::new(Tool::Whatgrew, "mute");
    let places = Places { bundled: vec![fake.dir.path().to_owned()], ..Places::default() };
    let cancel = Cancel::default();
    let started = Instant::now();
    std::thread::scope(|scope| {
        scope.spawn(|| {
            std::thread::sleep(Duration::from_millis(500));
            cancel.request();
        });
        assert!(matches!(probe(Tool::Whatgrew, &places, &cancel), Status::Broken { .. }));
    });
    assert!(started.elapsed() < Duration::from_secs(10));
    // Nothing is started any more after that.
    let call = Call { first: None, args: vec![], folder: None };
    assert_eq!(run(&fake.path(), &call, &cancel, |_| {}), Outcome::Cancelled);
}

#[test]
fn a_cancelled_tool_may_clean_up() {
    #[cfg(windows)]
    benchrack_core::process::set_helper(fake_tool().to_owned());
    let fake = Fake::new(Tool::Crashdummy, "hangs\ntidies-up");
    cancel_when_stuck(&fake);
    assert!(fake.path().with_extension("tidy").exists());
}

#[test]
fn cancelling_ends_the_tool_and_its_children() {
    cancel_when_stuck(&Fake::new(Tool::Crashdummy, "hangs"));
}

fn cancel_when_stuck(fake: &Fake) {
    let cancel = Cancel::default();
    let call = Call { first: None, args: vec![], folder: None };
    let started = Instant::now();
    let outcome = run(&fake.path(), &call, &cancel, |progress| {
        if progress.name == "stuck" {
            assert!(fake.child_lives());
            cancel.request();
        }
    });
    assert_eq!(outcome, Outcome::Cancelled);
    assert!(started.elapsed() < Duration::from_secs(20));
    assert!(!fake.child_lives());
}
