$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$requested = [Console]::In.ReadToEnd()
$parent = [IO.Path]::GetDirectoryName($requested)

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ExplorerFocus {
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int show);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);

    public static bool Activate(IntPtr window) {
        if (IsIconic(window)) ShowWindowAsync(window, 9);
        if (GetForegroundWindow() == window) return true;
        SetForegroundWindow(window);
        if (GetForegroundWindow() == window) return true;
        // Raise it once, then restore normal stacking.
        const uint keepBounds = 3;
        try { SetWindowPos(window, new IntPtr(-1), 0, 0, 0, 0, keepBounds); }
        finally { SetWindowPos(window, new IntPtr(-2), 0, 0, 0, 0, keepBounds); }
        SetForegroundWindow(window);
        return GetForegroundWindow() == window;
    }
}
'@

$explorer = New-Object -ComObject Shell.Application
$timer = [Diagnostics.Stopwatch]::StartNew()
do {
    foreach ($view in $explorer.Windows()) {
        try {
            $doc = $view.Document
            if ($doc.Folder.Self.Path -ne $parent) { continue }
            foreach ($selected in $doc.SelectedItems()) {
                if ($selected.Path -eq $requested -and [ExplorerFocus]::Activate([IntPtr]$view.HWND)) { exit 0 }
            }
        } catch [Runtime.InteropServices.COMException] {
            # Explorer can recreate a view while navigating to the selected file.
        }
    }
    Start-Sleep -Milliseconds 120
} while ($timer.ElapsedMilliseconds -lt 4000)
exit 1
