//! Starts a program together with everything it starts itself, and ends them together.

use std::io;
use std::process::{Child, Command, ExitStatus};
use std::time::{Duration, Instant};

#[cfg(unix)]
mod unix;
#[cfg(unix)]
use unix as platform;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows as platform;
#[cfg(windows)]
pub use windows::{INTERRUPT, interrupt, set_helper};

/// A running program and its children. Dropping it ends all of them.
#[derive(Debug)]
pub struct Tree {
    child: Child,
    group: platform::Group,
    gone: bool,
}

impl Tree {
    /// Starts the program without a console window and apart from our own process group.
    pub fn start(command: &mut Command) -> io::Result<Tree> {
        platform::prepare(command);
        let mut child = command.spawn()?;
        match platform::Group::adopt(&child) {
            Ok(group) => Ok(Tree { child, group, gone: false }),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                Err(error)
            }
        }
    }

    pub fn child(&mut self) -> &mut Child {
        &mut self.child
    }

    /// The exit status, if the program itself has ended. Its children may still run.
    pub fn try_wait(&mut self) -> io::Result<Option<ExitStatus>> {
        self.child.try_wait()
    }

    /// Writes down which processes belong to the program. On Unix they could not be found
    /// any more after it has died.
    pub fn look(&mut self) {
        self.group.look();
    }

    /// Asks the program to stop, as Ctrl-C does in a terminal, and gives it time to clean
    /// up. Whatever still runs after that is killed.
    pub fn stop(&mut self, patience: Duration) {
        if self.gone {
            return;
        }
        if matches!(self.child.try_wait(), Ok(None)) && self.group.ask_to_stop(&self.child) {
            let deadline = Instant::now() + patience;
            while matches!(self.child.try_wait(), Ok(None)) && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        self.kill();
    }

    /// Ends the program and its children at once.
    pub fn kill(&mut self) {
        if self.gone {
            return;
        }
        self.gone = true;
        self.group.kill(&mut self.child);
        let _ = self.child.wait();
    }
}

impl Drop for Tree {
    fn drop(&mut self) {
        self.kill();
    }
}
