#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod files;
mod formats;
mod history;
mod metadata;
mod shell;

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{
    menu::{MenuBuilder, SubmenuBuilder},
    Emitter, LogicalSize, Manager, WindowEvent,
};

#[derive(Default, Serialize, Deserialize)]
struct WindowState {
    width: u32,
    height: u32,
    maximized: bool,
}

fn window_setup(app: &mut tauri::App) -> tauri::Result<()> {
    let win = app.get_webview_window("main").unwrap();
    let folder = app.path().app_config_dir()?;
    let path = folder.join("window-state.json");
    let mut state = std::fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<WindowState>(&bytes).ok())
        .unwrap_or(WindowState {
            width: 1280,
            height: 800,
            maximized: false,
        });
    if let Some(screen) = win.current_monitor()? {
        let size = screen
            .work_area()
            .size
            .to_logical::<u32>(screen.scale_factor());
        state.width = state.width.max(800).min(size.width);
        state.height = state.height.max(600).min(size.height);
    }
    win.set_size(LogicalSize::new(state.width, state.height))?;
    win.center()?;
    if state.maximized {
        win.maximize()?;
    }
    let tracked = win.clone();
    let last = Mutex::new(state);
    win.on_window_event(move |event| {
        if let Ok(mut saved) = last.lock() {
            match event {
                WindowEvent::Resized(s)
                    if s.width > 0 && s.height > 0 && !tracked.is_minimized().unwrap_or(false) =>
                {
                    saved.maximized = tracked.is_maximized().unwrap_or(false);
                    if !saved.maximized {
                        let size = s.to_logical::<u32>(tracked.scale_factor().unwrap_or(1.0));
                        saved.width = size.width;
                        saved.height = size.height;
                    }
                }
                WindowEvent::CloseRequested { .. } if std::fs::create_dir_all(&folder).is_ok() => {
                    if let Ok(bytes) = serde_json::to_vec(&*saved) {
                        let _ = history::atomic(&path, &bytes);
                    }
                }
                _ => {}
            }
        }
    });
    win.show()?;
    Ok(())
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .menu(|app| {
            let languages = SubmenuBuilder::new(app, "Language")
                .text("zh", "中文")
                .text("en", "English")
                .text("ja", "日本語")
                .build()?;
            let file = SubmenuBuilder::new(app, "File")
                .item(&languages)
                .separator()
                .text("exit", "Exit")
                .build()?;
            let edit = SubmenuBuilder::new(app, "Edit")
                .undo()
                .redo()
                .separator()
                .cut()
                .copy()
                .paste()
                .select_all()
                .build()?;
            let window = SubmenuBuilder::new(app, "Window")
                .minimize()
                .maximize()
                .close_window()
                .build()?;
            MenuBuilder::new(app)
                .items(&[&file, &edit, &window])
                .build()
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            id @ ("zh" | "en" | "ja") => {
                let _ = app.emit("app-locale", id);
            }
            "exit" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.close();
                }
            }
            _ => {}
        })
        .setup(|app| {
            window_setup(app)?;
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("ipm", |_, request, responder| {
            tauri::async_runtime::spawn_blocking(move || {
                let response = commands::thumbnail(request.uri()).unwrap_or_else(|_| {
                    tauri::http::Response::builder()
                        .status(404)
                        .body(vec![])
                        .unwrap()
                });
                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![
            commands::confirm_action,
            commands::open_directory,
            commands::choose_output_directory,
            commands::add_directory,
            commands::remove_directory,
            commands::rename_directory,
            commands::open_folder,
            commands::reveal_image,
            commands::list_images,
            commands::rename_images,
            commands::transfer_images,
            commands::image_history,
            commands::delete_image,
            commands::save_path,
            commands::save_dialog,
            commands::read_metadata,
            commands::write_metadata,
            commands::read_edit,
            commands::restore_edit,
            commands::save_edit,
            commands::save_collage
        ])
        .run(tauri::generate_context!())
        .expect("Unable to run Image Prompt Manager");
}

#[cfg(test)]
mod tests;
