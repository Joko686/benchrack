//! The program is started suspended, put into a job object and then resumed. Ending the
//! job ends everything in it, also when benchrack itself crashes and Windows closes the
//! handle.

use std::io;
use std::mem::size_of;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::HANDLE;
use windows_sys::Win32::System::Console::{
    AttachConsole, CTRL_BREAK_EVENT, FreeConsole, GenerateConsoleCtrlEvent, SetConsoleCtrlHandler,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectBasicAccountingInformation, JobObjectExtendedLimitInformation, QueryInformationJobObject,
    SetInformationJobObject, TerminateJobObject,
};
use windows_sys::Win32::System::Threading::{CREATE_NO_WINDOW, CREATE_SUSPENDED};

/// How a program ends that does not handle the signal. The helper may get it, too.
const STATUS_CONTROL_C_EXIT: i32 = 0xC000_013A_u32 as i32;

#[derive(Debug)]
pub struct Group {
    job: OwnedHandle,
}

pub fn prepare(command: &mut Command) {
    // Without a window the program still gets a hidden console of its own, which is what
    // `ask_to_stop` needs.
    command.creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED);
}

/// The argument that makes a program call [`interrupt`].
pub const INTERRUPT: &str = "--interrupt";

/// The program that is started with [`INTERRUPT`].
static HELPER: OnceLock<PathBuf> = OnceLock::new();

/// Names a program that calls [`interrupt`] when it is started with [`INTERRUPT`] and the
/// number of a process. Only the first call counts.
pub fn set_helper(program: PathBuf) {
    let _ = HELPER.set(program);
}

/// Sends Ctrl-Break to the console of another process.
///
/// To do so, the caller has to join that console, and the signal reaches everybody there.
/// That is why a short-lived helper does this and not the program with the window.
pub fn interrupt(process: u32) -> bool {
    unsafe extern "system" fn ignore(_: u32) -> i32 {
        1
    }
    // SAFETY: plain system calls.
    unsafe {
        FreeConsole();
        if AttachConsole(process) == 0 {
            return false;
        }
        SetConsoleCtrlHandler(Some(ignore), 1);
        GenerateConsoleCtrlEvent(CTRL_BREAK_EVENT, 0) != 0
    }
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

    /// The job knows its processes.
    #[expect(clippy::unused_self, reason = "the other systems need it")]
    pub fn look(&self) {}

    /// Sends Ctrl-Break to the hidden console of the program. Without a helper there is no
    /// safe way to do that, and the program is killed right away.
    pub fn ask_to_stop(&self, child: &Child) -> bool {
        let Some(helper) = HELPER.get() else { return false };
        let helper = Command::new(helper)
            .args([INTERRUPT, &child.id().to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        helper.is_ok_and(|status| matches!(status.code(), Some(0 | STATUS_CONTROL_C_EXIT)))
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
