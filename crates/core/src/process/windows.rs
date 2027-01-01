//! The program is started suspended, put into a job object and then resumed. Ending the
//! job ends everything in it, also when benchrack itself crashes and Windows closes the
//! handle.

use std::io;
use std::mem::size_of;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::HANDLE;
use windows_sys::Win32::System::Console::{
    ATTACH_PARENT_PROCESS, AttachConsole, CTRL_BREAK_EVENT, FreeConsole, GenerateConsoleCtrlEvent,
    GetConsoleWindow, SetConsoleCtrlHandler,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectBasicAccountingInformation, JobObjectExtendedLimitInformation, QueryInformationJobObject,
    SetInformationJobObject, TerminateJobObject,
};
use windows_sys::Win32::System::Threading::{CREATE_NO_WINDOW, CREATE_SUSPENDED};

#[derive(Debug)]
pub struct Group {
    job: OwnedHandle,
}

pub fn prepare(command: &mut Command) {
    // Without a window the program still gets a hidden console of its own, which is what
    // `ask_to_stop` needs.
    command.creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED);
}

#[link(name = "ntdll", kind = "raw-dylib")]
unsafe extern "system" {
    /// Not in the official headers, but unchanged since Windows XP. The standard library
    /// does not expose the handle of the first thread, which `ResumeThread` would need.
    fn NtResumeProcess(process: HANDLE) -> i32;
}

impl Group {
    pub fn adopt(child: &Child) -> io::Result<Group> {
        let job = create_job()?;
        // SAFETY: both handles are open.
        if unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: the handle is open and has all rights, because we created the process.
        if unsafe { NtResumeProcess(child.as_raw_handle()) } < 0 {
            return Err(io::Error::other("the program could not be resumed"));
        }
        Ok(Group { job })
    }

    /// Sends Ctrl-Break to the hidden console of the program.
    pub fn ask_to_stop(&self, child: &Child) -> bool {
        // A process has at most one console, so only one thread may switch it at a time.
        static CONSOLE: Mutex<()> = Mutex::new(());
        let _one_at_a_time = CONSOLE.lock().unwrap_or_else(PoisonError::into_inner);

        unsafe extern "system" fn ignore(_: u32) -> i32 {
            1
        }
        // SAFETY: plain system calls. The handler stays installed, because the event can
        // reach us a moment later, and a program with a window has no other use for it.
        unsafe {
            let had_console = !GetConsoleWindow().is_null();
            SetConsoleCtrlHandler(Some(ignore), 1);
            if had_console {
                FreeConsole();
            }
            let attached = AttachConsole(child.id()) != 0;
            let sent = attached && GenerateConsoleCtrlEvent(CTRL_BREAK_EVENT, 0) != 0;
            if attached {
                FreeConsole();
            }
            if had_console {
                AttachConsole(ATTACH_PARENT_PROCESS);
            }
            sent
        }
    }

    pub fn kill(&mut self, _child: &mut Child) {
        // SAFETY: the job handle is open and ours.
        unsafe {
            TerminateJobObject(self.job.as_raw_handle(), 1);
        }
        // Termination is asynchronous, and files stay locked until the last one is gone.
        let deadline = Instant::now() + Duration::from_secs(2);
        while self.active() > 0 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    fn active(&self) -> u32 {
        // SAFETY: a plain C struct for which all zeroes is valid.
        let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { std::mem::zeroed() };
        // SAFETY: pointer and size describe `info`, which outlives the call.
        let known = unsafe {
            QueryInformationJobObject(
                self.job.as_raw_handle(),
                JobObjectBasicAccountingInformation,
                (&raw mut info).cast(),
                size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                std::ptr::null_mut(),
            )
        };
        if known == 0 { 0 } else { info.ActiveProcesses }
    }
}

fn create_job() -> io::Result<OwnedHandle> {
    // SAFETY: null attributes and name are allowed; the result is checked before use.
    let job = unsafe {
        let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        OwnedHandle::from_raw_handle(handle)
    };
    // SAFETY: a plain C struct for which all zeroes is valid.
    let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    // SAFETY: pointer and size describe `limits`, which outlives the call.
    let set = unsafe {
        SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
    };
    if set == 0 { Err(io::Error::last_os_error()) } else { Ok(job) }
}
