//! The program leads a process group of its own. A tool may put its children into
//! further groups, so its descendants are written down from time to time, and before it is
//! asked to stop.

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
        self.look();
        let sent = signal(self.leader, libc::SIGTERM);
        signal(self.leader, libc::SIGCONT);
        sent
    }

    pub fn look(&self) {
        let now = list();
        let mut known = self.descendants.lock().unwrap_or_else(PoisonError::into_inner);
        *known = family(&now, self.leader, &known);
    }

    pub fn kill(&mut self, child: &mut Child) {
        // Still running means that its children can be found. Otherwise the last list has
        // to do.
        if matches!(child.try_wait(), Ok(None)) {
            signal(self.leader, libc::SIGSTOP);
            self.look();
        }
        signal(-self.leader, libc::SIGKILL);
        let known = std::mem::take(self.descendants.get_mut().unwrap_or_else(PoisonError::into_inner));
        if !known.is_empty() {
            for process in family(&list(), self.leader, &known) {
                signal(process.id, libc::SIGKILL);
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

/// The descendants of `root`, and those of `known` that still run, with their own. A process
/// whose parent has ended belongs to somebody else from then on.
fn family(all: &[Process], root: libc::pid_t, known: &[Process]) -> Vec<Process> {
    let mut found = descendants(all, root);
    for process in all.iter().filter(|p| known.iter().any(|k| k.id == p.id && k.started == p.started)) {
        for member in std::iter::once(process.clone()).chain(descendants(all, process.id)) {
            if !found.contains(&member) {
                found.push(member);
            }
        }
    }
    found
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
    fn a_process_is_not_forgotten_when_its_parent_ends() {
        let read = |lines: &[&str]| lines.iter().filter_map(|line| read(line)).collect::<Vec<_>>();
        let before = read(&["10 1 Fri 09:00", "11 10 Fri 09:01", "12 11 Fri 09:02", "13 11 Fri 09:03"]);
        let known = family(&before, 10, &[]);
        // 11 has ended, 12 has started 14, and 13 is the number of another program now.
        let now = read(&["10 1 Fri 09:00", "12 1 Fri 09:02", "14 12 Fri 09:05", "13 1 Fri 09:06"]);
        let ids: Vec<_> = family(&now, 10, &known).iter().map(|p| p.id).collect();
        assert_eq!(ids, [12, 14]);
    }

    #[test]
    fn our_own_process_is_in_the_list() {
        let own = libc::pid_t::try_from(std::process::id()).unwrap();
        assert!(list().iter().any(|p| p.id == own && !p.started.is_empty()));
    }
}
