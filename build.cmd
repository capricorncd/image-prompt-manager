@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
set "ipm_exit=1"
set "exe=image-prompt-manager.exe"
set "out=release"
set "CARGO_TARGET_DIR=%CD%\apps\desktop\src-tauri\target"
set "bin=%CARGO_TARGET_DIR%\release"
set "stamp=node_modules\.ipm-package-lock.json"
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

echo Image Prompt Manager - Windows x64 portable build
echo Project: "%CD%"
echo.
if not exist "apps\desktop\scripts\portable.mjs" goto wrong_folder
if not exist "package-lock.json" goto wrong_folder
for %%T in (node.exe npm.cmd cargo.exe tar.exe) do (
    where.exe /q %%T
    if errorlevel 1 (
        echo [ERROR] Missing %%T. Install Node.js 24+ and Rust MSVC, then reopen this script.
        goto finish
    )
)
node.exe -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 && process.arch === 'x64' ? 0 : 1)"
if errorlevel 1 (
    echo [ERROR] This project needs Node.js 24 or later for Windows x64.
    goto finish
)

echo [1/3] Checking dependencies...
if not exist "node_modules\.bin\tauri.cmd" goto install
if not exist "node_modules\.bin\vite.cmd" goto install
if not exist "node_modules\.bin\tsc.cmd" goto install
if not exist "node_modules\exiftool-vendored.exe\bin\exiftool.exe" goto install
fc.exe /b package-lock.json "%stamp%" >nul 2>&1
if not errorlevel 1 goto build

:install
echo Installing dependencies from package-lock.json...
call npm.cmd ci --include=dev --prefer-offline --no-audit --no-fund
if errorlevel 1 goto failed
copy /b /y package-lock.json "%stamp%" >nul || goto failed

:build
echo [2/3] Building icons, frontend, desktop app and portable ZIP...
call npm.cmd run package:portable
if errorlevel 1 goto failed
if not exist "%bin%\%exe%" goto failed
if not exist "%bin%\exiftool\exiftool_files\exiftool.pl" goto failed
if not exist "%out%\Image-Prompt-Manager-Tauri-win-x64.zip" goto failed

echo [3/3] Updating the local app...
robocopy.exe "%bin%\exiftool" "%out%\exiftool" /E /XJ /R:1 /W:1 /NFL /NDL /NJH /NJS /NP
if errorlevel 8 goto failed
copy /b /y "%bin%\%exe%" "%out%\%exe%.new" >nul || goto failed
fc.exe /b "%bin%\%exe%" "%out%\%exe%.new" >nul || goto failed
move /y "%out%\%exe%.new" "%out%\%exe%" >nul
if errorlevel 1 (
    echo [ERROR] Cannot replace the EXE. Close Image Prompt Manager and try again.
    goto finish
)
set "ipm_exit=0"
echo.
echo [OK] "%CD%\%out%\%exe%"
echo [ZIP] "%CD%\%out%\Image-Prompt-Manager-Tauri-win-x64.zip"
goto finish

:wrong_folder
echo [ERROR] Place build.cmd in the image-prompt-manager project root.
goto finish

:failed
echo.
echo [ERROR] Build failed. Check the messages above. The main EXE was not replaced.

:finish
echo.
popd
if /i not "%~1"=="--no-pause" pause
exit /b %ipm_exit%
