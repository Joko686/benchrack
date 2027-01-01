//! The program leads a process group of its own. A tool may put its children into
//! further groups, so before it is asked to stop, its descendants are written down.

use std::io;
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

#[derive(Debug)]
pub struct Group {
    leader: libc::pid_t,
    descendants: Mutex<Vec<Process>>,
}

/// The start time tells a process from a later one with the same number.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Process {
    id: libc::pid_t,
    parent: libc::pid_t,
    started: String,
}

pub fn prepare(command: &mut Command) {
    command.process_group(0);
}

fn signal(target: libc::pid_t, signal: libc::c_int) -> bool {
    // SAFETY: a plain system call.
    unsafe { libc::kill(target, signal) == 0 }
}

impl Group {
    pub fn adopt(child: &Child) -> io::Result<Group> {
        let leader = libc::pid_t::try_from(child.id()).map_err(io::Error::other)?;
        Ok(Group { leader, descendants: Mutex::default() })
    }

    pub fn ask_to_stop(&self, _child: &Child) -> bool {
        // A stopped program cannot start another child while we look.
        signal(self.leader, libc::SIGSTOP);
        self.remember_descendants();
        let sent = signal(self.leader, libc::SIGTERM);
        signal(self.leader, libc::SIGCONT);
        sent
    }

    fn remember_descendants(&self) {
        let found = descendants(&list(), self.leader);
        *self.descendants.lock().unwrap_or_else(PoisonError::into_inner) = found;
    }

    pub fn kill(&mut self, child: &mut Child) {
        // Still running means that its children can be found. Otherwise the list from
        // `ask_to_stop` has to do.
        if matches!(child.try_wait(), Ok(None)) {
            signal(self.leader, libc::SIGSTOP);
            self.remember_descendants();
        }
        signal(-self.leader, libc::SIGKILL);
        let known = std::mem::take(self.descendants.get_mut().unwrap_or_else(PoisonError::into_inner));
        if !known.is_empty() {
            let now = list();
            for process in known {
                // The parent changes when the original one has ended.
                if now.iter().any(|p| p.id == process.id && p.started == process.started) {
                    signal(process.id, libc::SIGKILL);
                }
            }
        }
        let _ = child.wait();
        // Killed children disappear a moment later.
        let deadline = Instant::now() + Duration::from_millis(500);
        while signal(-self.leader, 0) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(2));
        }
    }
}

/// All processes of the system. Empty if `ps` is missing; then only the group is ended.
fn list() -> Vec<Process> {
    let output = Command::new("ps")
        .args(["-A", "-o", "pid=", "-o", "ppid=", "-o", "lstart="])
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output();
    let Ok(output) = output else { return Vec::new() };
    String::from_utf8_lossy(&output.stdout).lines().filter_map(read).collect()
}

fn read(line: &str) -> Option<Process> {
    let mut words = line.split_whitespace();
    let id = words.next()?.parse().ok()?;
    let parent = words.next()?.parse().ok()?;
    Some(Process { id, parent, started: words.collect::<Vec<_>>().join(" ") })
}

fn descendants(all: &[Process], root: libc::pid_t) -> Vec<Process> {
    let mut found: Vec<Process> = Vec::new();
    let mut parents = vec![root];
    while let Some(parent) = parents.pop() {
        for process in all.iter().filter(|p| p.parent == parent && p.id != root) {
            if !found.contains(process) {
                parents.push(process.id);
                found.push(process.clone());
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn descendants_of_all_levels_are_found() {
        let all: Vec<Process> = [
            "  1     0 Fri Jan  1 08:00:00 2027",
            " 10     1 Fri Jan  1 09:00:00 2027",
            " 11    10 Fri Jan  1 09:00:01 2027",
            " 12    11 Fri Jan  1 09:00:02 2027",
            " 20     1 Fri Jan  1 09:00:03 2027",
            "garbage",
        ]
        .iter()
        .filter_map(|line| read(line))
        .collect();
        assert_eq!(all.len(), 5);
        let ids: Vec<_> = descendants(&all, 10).iter().map(|p| p.id).collect();
        assert_eq!(ids, [11, 12]);
        assert!(descendants(&all, 20).is_empty());
    }

    #[test]
    fn our_own_process_is_in_the_list() {
        let own = libc::pid_t::try_from(std::process::id()).unwrap();
        assert!(list().iter().any(|p| p.id == own && !p.started.is_empty()));
    }
}
