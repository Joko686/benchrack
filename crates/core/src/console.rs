//! Prints although a program with a window has no console on Windows.

use std::io::Write;

/// Failing to print is not worth a message: there is nowhere to show it.
pub fn print(text: &str) {
    #[cfg(windows)]
    attach();
    let _ = writeln!(std::io::stdout(), "{text}");
}

/// Uses the console of the terminal that started us, unless the output goes somewhere
/// else already.
#[cfg(windows)]
fn attach() {
    use windows_sys::Win32::System::Console::{
        ATTACH_PARENT_PROCESS, AttachConsole, GetStdHandle, STD_OUTPUT_HANDLE,
    };
    // SAFETY: plain system calls.
    unsafe {
        if GetStdHandle(STD_OUTPUT_HANDLE).is_null() {
            AttachConsole(ATTACH_PARENT_PROCESS);
        }
    }
}
