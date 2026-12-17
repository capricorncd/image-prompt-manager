use anyhow::{ensure, Result};
use std::path::Path;

#[cfg(windows)]
pub fn trash(file: &Path) -> Result<()> {
    use windows::{
        core::HSTRING,
        Win32::{System::Com::*, UI::Shell::*},
    };
    let name = HSTRING::from(file.as_os_str());
    // Run the shell operation on an STA and never fall back to filesystem deletion.
    std::thread::spawn(move || -> Result<()> {
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            let result = (|| -> Result<()> {
                let operation: IFileOperation =
                    CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER)?;
                operation.SetOperationFlags(FOFX_RECYCLEONDELETE | FOF_ALLOWUNDO | FOF_NO_UI)?;
                let item: IShellItem = SHCreateItemFromParsingName(&name, None)?;
                operation.DeleteItem(&item, None)?;
                operation.PerformOperations()?;
                ensure!(
                    !operation.GetAnyOperationsAborted()?.as_bool(),
                    "Recycle cancelled"
                );
                Ok(())
            })();
            CoUninitialize();
            result
        }
    })
    .join()
    .map_err(|_| anyhow::anyhow!("Recycle failed"))??;
    ensure!(!file.try_exists()?, "File was not recycled");
    Ok(())
}

#[cfg(windows)]
pub fn open(path: &Path, select: bool) -> Result<()> {
    use base64::Engine;
    use std::{
        io::Write,
        os::windows::process::CommandExt,
        process::{Command, Stdio},
    };
    let win = std::path::PathBuf::from(
        std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()),
    );
    let mut explorer = Command::new(win.join("explorer.exe"));
    if select {
        explorer.arg("/select,");
    }
    explorer.arg(path).spawn()?;
    if select {
        let file = path.to_path_buf();
        std::thread::spawn(move || {
            let script: Vec<u8> = include_str!("reveal-file.ps1")
                .encode_utf16()
                .flat_map(u16::to_le_bytes)
                .collect();
            if let Ok(mut child) =
                Command::new(win.join("System32/WindowsPowerShell/v1.0/powershell.exe"))
                    .creation_flags(0x08000000)
                    .args(["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand"])
                    .arg(base64::engine::general_purpose::STANDARD.encode(script))
                    .stdin(Stdio::piped())
                    .spawn()
            {
                let _ = child
                    .stdin
                    .take()
                    .unwrap()
                    .write_all(file.to_string_lossy().as_bytes());
                let _ = child.wait();
            }
        });
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn trash(file: &Path) -> Result<()> {
    // Ask Foundation to move the item to Trash. Never fall back to unlink.
    let script = r#"ObjC.import('Foundation');
        function run(args) {
            const url = $.NSURL.fileURLWithPath(args[0]);
            if (!$.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, null)) {
                throw Error('Could not move item to Trash');
            }
        }"#;
    ensure!(file.is_absolute(), "Expected an absolute path");
    let status = std::process::Command::new("/usr/bin/osascript")
        .args(["-l", "JavaScript", "-e", script])
        .arg(file)
        .status()?;
    ensure!(status.success() && !file.try_exists()?, "Move to Trash failed");
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn open(path: &Path, select: bool) -> Result<()> {
    ensure!(path.is_absolute(), "Expected an absolute path");
    let mut command = std::process::Command::new("/usr/bin/open");
    if select {
        command.arg("-R");
    }
    ensure!(command.arg(path).status()?.success(), "Finder could not open the path");
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn trash(_: &Path) -> Result<()> {
    anyhow::bail!("Recycle Bin requires Windows")
}
#[cfg(not(any(windows, target_os = "macos")))]
pub fn open(_: &Path, _: bool) -> Result<()> {
    anyhow::bail!("Explorer requires Windows")
}
