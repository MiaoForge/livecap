use std::ffi::OsStr;

#[cfg(target_os = "windows")]
pub fn open_shell_item(item: &OsStr) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        core::{PCWSTR, w},
    };
    let item: Vec<u16> = item.encode_wide().chain(std::iter::once(0)).collect();
    // Callers supply one fixed local directory or validated HTTPS URI.
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(item.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if result.0 as isize > 32 {
        Ok(())
    } else {
        Err("无法打开所选位置。".into())
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
pub fn open_shell_item(item: &OsStr) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let opener = "/usr/bin/open";
    #[cfg(target_os = "linux")]
    let opener = "xdg-open";
    // Pass the validated URI or local path as one argument, without a shell.
    std::process::Command::new(opener)
        .arg(item)
        .status()
        .map_err(|_| "无法打开所选位置。".to_string())?
        .success()
        .then_some(())
        .ok_or_else(|| "无法打开所选位置。".into())
}
