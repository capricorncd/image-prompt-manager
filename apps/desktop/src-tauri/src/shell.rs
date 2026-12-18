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
fn select_in_explorer(path: &Path) -> Result<()> {
    use anyhow::Context;
    use windows::{
        core::HSTRING,
        Win32::{
            System::Com::{
                CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED,
            },
            UI::Shell::{SHOpenFolderAndSelectItems, SHParseDisplayName},
        },
    };

    ensure!(path.is_absolute(), "Expected an absolute image path");
    let name = HSTRING::from(dunce::simplified(path).as_os_str());
    // A Tauri worker may already be initialized for MTA. Keep the PIDL on one STA.
    std::thread::spawn(move || unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let mut item = std::ptr::null_mut();
        let result = SHParseDisplayName(&name, None, &mut item, 0, None).and_then(|()| {
            // With no child list, Explorer selects the full item in its parent folder.
            SHOpenFolderAndSelectItems(item, None, 0)
        });
        CoTaskMemFree(Some(item.cast()));
        CoUninitialize();
        result
    })
    .join()
    .map_err(|_| anyhow::anyhow!("Explorer selection thread failed"))?
    .with_context(|| format!("Could not select {} in Explorer", path.display()))
}

#[cfg(windows)]
pub fn open(path: &Path, select: bool) -> Result<()> {
    let win = std::path::PathBuf::from(
        std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()),
    );
    if !select {
        std::process::Command::new(win.join("explorer.exe"))
            .arg(path)
            .spawn()?;
        return Ok(());
    }

    select_in_explorer(path)?;
    // Preserve foreground activation for an existing or minimized Explorer window.
    focus_explorer(win, path.to_path_buf());
    Ok(())
}

#[cfg(windows)]
fn focus_explorer(win: std::path::PathBuf, file: std::path::PathBuf) {
    use base64::Engine;
    use std::{
        io::Write,
        os::windows::process::CommandExt,
        process::{Command, Stdio},
    };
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
            if let Some(mut input) = child.stdin.take() {
                let _ = input.write_all(file.to_string_lossy().as_bytes());
            }
            let _ = child.wait();
        }
    });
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
    ensure!(
        status.success() && !file.try_exists()?,
        "Move to Trash failed"
    );
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn open(path: &Path, select: bool) -> Result<()> {
    ensure!(path.is_absolute(), "Expected an absolute path");
    let mut command = std::process::Command::new("/usr/bin/open");
    if select {
        command.arg("-R");
    }
    ensure!(
        command.arg(path).status()?.success(),
        "Finder could not open the path"
    );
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
