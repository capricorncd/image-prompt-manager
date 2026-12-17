use crate::{
    files::{self, Library},
    formats, history, metadata, shell,
};
use anyhow::{ensure, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs,
    path::PathBuf,
    sync::{LazyLock, RwLock},
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;

type Reply<T> = std::result::Result<T, String>;
static LIBRARY: LazyLock<RwLock<Library>> = LazyLock::new(Default::default);
fn read<T>(f: impl FnOnce(&Library) -> Result<T>) -> Result<T> {
    let lock = LIBRARY
        .read()
        .map_err(|_| anyhow::anyhow!("Library unavailable"))?;
    f(&lock)
}
fn write<T>(f: impl FnOnce(&mut Library) -> Result<T>) -> Result<T> {
    let mut lock = LIBRARY
        .write()
        .map_err(|_| anyhow::anyhow!("Library unavailable"))?;
    f(&mut lock)
}
async fn task<T: Send + 'static>(job: impl FnOnce() -> Result<T> + Send + 'static) -> Reply<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))
}
#[tauri::command]
pub async fn confirm_action(window: WebviewWindow, message: String) -> Reply<bool> {
    task(move || {
        Ok(window
            .dialog()
            .message(message)
            .parent(&window)
            .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancel)
            .blocking_show())
    })
    .await
}
#[tauri::command]
pub async fn open_directory(window: WebviewWindow) -> Reply<Option<PathBuf>> {
    task(move || {
        let Some(folder) = window
            .dialog()
            .file()
            .set_parent(&window)
            .blocking_pick_folder()
        else {
            return Ok(None);
        };
        let path = folder.into_path()?;
        write(|lib| Ok(lib.add(&path)))
    })
    .await
}
#[tauri::command]
pub async fn choose_output_directory(window: WebviewWindow) -> Reply<Option<PathBuf>> {
    task(move || {
        let result = window
            .dialog()
            .file()
            .set_parent(&window)
            .blocking_pick_folder();
        let path = result
            .map(|file| file.into_path())
            .transpose()?
            .map(dunce::canonicalize)
            .transpose()?;
        write(|lib| {
            lib.output = path.clone();
            Ok(path)
        })
    })
    .await
}
#[tauri::command]
pub async fn add_directory(dir: PathBuf) -> Reply<Option<PathBuf>> {
    task(move || write(|lib| Ok(lib.add(&dir)))).await
}
#[tauri::command]
pub async fn remove_directory(dir: PathBuf) -> Reply<()> {
    task(move || {
        write(|lib| {
            lib.roots.remove(&dir);
            Ok(())
        })
    })
    .await
}
#[tauri::command]
pub async fn rename_directory(dir: PathBuf, new_name: String) -> Reply<Value> {
    task(move || write(|lib| Ok(json!({"ok":true,"newPath":lib.rename_dir(&dir,&new_name)?}))))
        .await
}
#[tauri::command]
pub async fn open_folder(dir: PathBuf) -> Reply<()> {
    task(move || {
        read(|lib| {
            lib.folder(&dir)?;
            shell::open(&dir, false)
        })
    })
    .await
}
#[tauri::command]
pub async fn reveal_image(file: PathBuf) -> Reply<()> {
    task(move || {
        read(|lib| {
            lib.image(&file)?;
            shell::open(&file, true)
        })
    })
    .await
}
#[tauri::command]
pub async fn list_images(dir: PathBuf) -> Reply<Vec<PathBuf>> {
    task(move || read(|lib| lib.list(&dir))).await
}
#[tauri::command]
pub async fn rename_images(files: Vec<PathBuf>, prefix: String) -> Reply<Vec<Value>> {
    task(move || write(|lib| lib.rename(&files, &prefix))).await
}
#[tauri::command]
pub async fn transfer_images(
    files: Vec<PathBuf>,
    destination: PathBuf,
    copy: bool,
) -> Reply<Value> {
    task(move || write(|lib| lib.transfer(&files, &destination, copy))).await
}
#[tauri::command]
pub async fn image_history(file: PathBuf) -> Reply<bool> {
    task(move || {
        read(|lib| {
            lib.image(&file)?;
            history::has(&file)
        })
    })
    .await
}
#[tauri::command]
pub async fn delete_image(file: PathBuf, include_history: bool) -> Reply<Value> {
    task(move || {
        write(|lib| {
            lib.image(&file)?;
            let trashed = include_history && history::has(&file)?;
            if trashed {
                shell::trash(&history::dir(&file)?)?;
            }
            Ok(match shell::trash(&file) {
                Ok(()) => json!({"ok":true}),
                Err(e) => json!({"ok":false,"historyTrashed":trashed,"error":e.to_string()}),
            })
        })
    })
    .await
}
#[tauri::command]
pub async fn save_path(file: PathBuf, name: String) -> Reply<PathBuf> {
    task(move || read(|lib| lib.save_path(&file, &name))).await
}
#[tauri::command]
pub async fn save_dialog(
    window: WebviewWindow,
    file: PathBuf,
    name: String,
) -> Reply<Option<PathBuf>> {
    task(move || {
        let suggested = read(|lib| lib.save_path(&file, &name))?;
        let picked = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_directory(suggested.parent().unwrap())
            .set_file_name(suggested.file_name().unwrap().to_string_lossy())
            .add_filter("Image", &[file.extension().unwrap().to_str().unwrap()])
            .blocking_save_file();
        let path = picked.map(|file| file.into_path()).transpose()?;
        write(|lib| {
            lib.save_target = path.clone();
            Ok(path)
        })
    })
    .await
}
#[tauri::command]
pub async fn read_metadata(file: PathBuf) -> Reply<Value> {
    task(move || {
        read(|lib| {
            lib.image(&file)?;
            metadata::read(&file)
        })
    })
    .await
}
#[tauri::command]
pub async fn write_metadata(
    file: PathBuf,
    target: Option<PathBuf>,
    expected_revision: Option<String>,
    change: metadata::Change,
) -> Reply<Option<Value>> {
    task(move || {
        write(|lib| {
            lib.image(&file)?;
            let confirmed = if let Some(path) = &target {
                lib.check_output(&file, path)?
            } else {
                true
            };
            if target.is_some() && confirmed {
                lib.save_target = None;
            }
            metadata::write(
                &file,
                target.as_deref().unwrap_or(&file),
                expected_revision.as_deref(),
                change,
                confirmed,
            )?;
            if target.is_some() {
                Ok(None)
            } else {
                Ok(Some(metadata::read(&file)?))
            }
        })
    })
    .await
}
#[tauri::command]
pub async fn read_edit(file: PathBuf) -> Reply<Response> {
    task(move || {
        // Opening a file can complete an interrupted edit transaction.
        write(|lib| {
            lib.image(&file)?;
            let (info, bytes) = history::read(&file)?;
            let header = serde_json::to_vec(&info)?;
            let mut out = Vec::with_capacity(4 + header.len() + bytes.len());
            out.extend(u32::try_from(header.len())?.to_le_bytes());
            out.extend(header);
            out.extend(bytes);
            Ok(Response::new(out))
        })
    })
    .await
}
#[tauri::command]
pub async fn restore_edit(file: PathBuf, revision: String) -> Reply<String> {
    task(move || {
        write(|lib| {
            lib.image(&file)?;
            history::restore(&file, &revision)
        })
    })
    .await
}
fn unpack<T: serde::de::DeserializeOwned>(request: &Request<'_>) -> Reply<(T, Vec<u8>)> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("Expected binary IPC".into());
    };
    let len = data.get(..4).ok_or("Invalid packet")?;
    let end = u32::from_le_bytes(len.try_into().unwrap()) as usize + 4;
    let info = serde_json::from_slice(data.get(4..end).ok_or("Invalid header")?)
        .map_err(|e| e.to_string())?;
    Ok((info, data[end..].to_vec()))
}
#[derive(Deserialize)]
struct Edit {
    file: PathBuf,
    revision: String,
    recipe: history::Recipe,
    mode: String,
}
#[tauri::command]
pub async fn save_edit(request: Request<'_>) -> Reply<String> {
    let (edit, bytes) = unpack::<Edit>(&request)?;
    task(move || {
        write(|lib| {
            lib.image(&edit.file)?;
            history::save(&edit.file, &edit.revision, edit.recipe, &bytes, &edit.mode)
        })
    })
    .await
}
#[derive(Deserialize)]
struct Collage {
    dir: PathBuf,
    output: PathBuf,
}
#[tauri::command]
pub async fn save_collage(request: Request<'_>) -> Reply<Value> {
    let (op, bytes) = unpack::<Collage>(&request)?;
    task(move || {
        write(|lib| {
            lib.folder(&op.dir)?;
            let here = op.dir == op.output;
            ensure!(
                here || lib.output.as_ref() == Some(&op.output),
                "Choose an output directory"
            );
            ensure!(
                dunce::canonicalize(&op.output)? == op.output,
                "Folder changed"
            );
            let file = files::collage(&op.output, &bytes)?;
            Ok(json!({"path":file,"savedHere":here}))
        })
    })
    .await
}

pub fn thumbnail(uri: &tauri::http::Uri) -> Result<tauri::http::Response<Vec<u8>>> {
    let path = url::form_urlencoded::parse(uri.query().unwrap_or_default().as_bytes())
        .find(|(k, _)| k == "path")
        .context("Missing path")?
        .1;
    let file = PathBuf::from(path.as_ref());
    read(|lib| {
        lib.image(&file)?;
        Ok(tauri::http::Response::builder()
            .header("Content-Type", formats::mime(&file))
            .header("Cache-Control", "no-store")
            .header("X-Content-Type-Options", "nosniff")
            .body(fs::read(&file)?)?)
    })
}
