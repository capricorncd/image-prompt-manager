use crate::{formats::*, history};
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};

#[derive(Default)]
pub struct Library {
    pub roots: HashSet<PathBuf>,
    pub output: Option<PathBuf>,
    pub save_target: Option<PathBuf>,
}
pub(crate) fn is_link(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        m.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        m.is_symlink()
    }
}
pub fn valid_name(name: &str) -> Result<()> {
    ensure!(
        !name.is_empty()
            && !name.ends_with([' ', '.'])
            && !name
                .chars()
                .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c)),
        "Invalid file name"
    );
    let key = name.split('.').next().unwrap().trim().to_uppercase();
    ensure!(
        !matches!(key.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            && !((key.starts_with("COM") || key.starts_with("LPT"))
                && key.len() == 4
                && key.as_bytes()[3].is_ascii_digit()),
        "Reserved file name"
    );
    Ok(())
}
impl Library {
    pub fn add(&mut self, path: &Path) -> Option<PathBuf> {
        if !path.is_absolute() {
            return None;
        }
        let mut dir = dunce::canonicalize(path).ok()?;
        if dir.is_file() {
            dir.pop();
        }
        if !dir.is_dir() {
            return None;
        }
        self.roots.insert(dir.clone());
        Some(dir)
    }
    pub fn folder(&self, path: &Path) -> Result<()> {
        ensure!(
            self.roots.contains(path) && dunce::canonicalize(path)? == path && path.is_dir(),
            "Folder is not open"
        );
        Ok(())
    }
    pub fn image(&self, path: &Path) -> Result<()> {
        self.folder(path.parent().context("No folder")?)?;
        let m = fs::symlink_metadata(path)?;
        valid_name(
            path.file_name()
                .and_then(|s| s.to_str())
                .context("Invalid file")?,
        )?;
        ensure!(
            m.is_file() && !is_link(&m) && !mime(path).is_empty(),
            "Expected an image"
        );
        Ok(())
    }
    pub fn list(&self, dir: &Path) -> Result<Vec<PathBuf>> {
        self.folder(dir)?;
        let mut paths = vec![];
        for item in fs::read_dir(dir)? {
            let item = item?;
            if item.file_type()?.is_file() && !mime(&item.path()).is_empty() {
                paths.push(item.path());
            }
        }
        Ok(paths)
    }
    pub fn rename_dir(&mut self, dir: &Path, name: &str) -> Result<PathBuf> {
        self.folder(dir)?;
        let name = name.trim();
        valid_name(name)?;
        let next = dir.parent().context("Cannot rename a drive")?.join(name);
        if dir == next {
            return Ok(next);
        }
        if key(dir) == key(&next) {
            fs::rename(dir, &next)?
        } else {
            move_new(dir, &next)?
        }
        self.roots = self
            .roots
            .drain()
            .map(|old| match old.strip_prefix(dir) {
                Ok(suffix) => next.join(suffix),
                Err(_) => old,
            })
            .collect();
        self.output = None;
        self.save_target = None;
        Ok(next)
    }
    pub fn save_path(&self, file: &Path, name: &str) -> Result<PathBuf> {
        self.image(file)?;
        let name = name.trim();
        valid_name(name)?;
        Ok(file.with_file_name(format!(
            "{}.{}",
            name,
            file.extension().unwrap().to_string_lossy()
        )))
    }
    pub fn check_output(&self, source: &Path, path: &Path) -> Result<bool> {
        let parent = path.parent().context("No parent")?;
        ensure!(
            parent.is_absolute() && dunce::canonicalize(parent)? == parent,
            "Invalid output folder"
        );
        valid_name(
            path.file_name()
                .and_then(|s| s.to_str())
                .context("Invalid filename")?,
        )?;
        ensure!(
            mime(source) == mime(path),
            "Output format must match the source image"
        );
        let confirmed = self.save_target.as_deref() == Some(path);
        ensure!(
            source.parent() == Some(parent) || self.output.as_deref() == Some(parent) || confirmed,
            "Choose an output folder first"
        );
        ensure!(key(source) != key(path), "Choose a different file");
        if path.try_exists()? {
            ensure!(
                confirmed && !is_link(&fs::symlink_metadata(path)?) && path.is_file(),
                "Target exists"
            );
        }
        Ok(confirmed)
    }
    pub fn rename(&self, files: &[PathBuf], prefix: &str) -> Result<Vec<Value>> {
        ensure!(!files.is_empty(), "No images selected");
        let prefix = prefix.trim();
        valid_name(prefix)?;
        let parent = files[0].parent().context("Missing folder")?;
        self.folder(parent)?;
        let mut seen = HashSet::new();
        let mut changes = vec![];
        let mut moves = vec![];
        let mut history_targets = vec![];
        for (i, from) in files.iter().enumerate() {
            self.image(from)?;
            ensure!(
                from.parent() == Some(parent) && seen.insert(key(from)),
                "Invalid or repeated image path"
            );
            let name = format!(
                "{}_{:04}.{}",
                prefix,
                i + 1,
                from.extension().unwrap().to_string_lossy()
            );
            valid_name(&name)?;
            let to = parent.join(name);
            if from == &to {
                continue;
            }
            changes.push(json!({"originalPath":from,"newPath":to}));
            moves.push((from.clone(), to.clone()));
            let old = history::dir(from)?;
            let new = history::dir(&to)?;
            if old != new {
                history_targets.push(new.clone());
                if old.try_exists()? {
                    moves.push((old, new));
                }
            }
        }
        let sources: HashSet<_> = moves.iter().map(|(p, _)| key(p)).collect();
        for to in moves.iter().map(|(_, p)| p).chain(history_targets.iter()) {
            ensure!(
                sources.contains(&key(to)) || !to.try_exists()?,
                "Already exists: {}",
                to.display()
            );
        }
        if !moves.is_empty() {
            stage_moves(parent, &moves)?;
        }
        Ok(changes)
    }
    pub fn transfer(&self, files: &[PathBuf], dest: &Path, copy: bool) -> Result<Value> {
        self.folder(dest)?;
        let dir = files
            .first()
            .and_then(|p| p.parent())
            .context("Select images")?;
        self.folder(dir)?;
        ensure!(
            key(dir) != key(dest) && files.iter().all(|p| p.parent() == Some(dir)),
            "Choose different open folders"
        );
        let (mut completed, mut conflicts, mut errors) = (vec![], vec![], vec![]);
        let mut seen = HashSet::new();
        for file in files {
            if !seen.insert(key(file)) {
                continue;
            }
            let result = (|| -> Result<()> {
                self.image(file)?;
                let target = dest.join(file.file_name().unwrap());
                let old = history::dir(file)?;
                let new = history::dir(&target)?;
                if target.try_exists()? || new.try_exists()? {
                    conflicts.push(file);
                    return Ok(());
                }
                let original = fs::metadata(file)?;
                let stage = tempfile::Builder::new().prefix(".ipm-").tempdir_in(dest)?;
                let temp = stage.path().join("image");
                let cache = stage.path().join("history");
                let mut records = vec![];
                let has_history = old.is_dir();
                if has_history {
                    fs::create_dir(&cache)?;
                    for item in fs::read_dir(&old)? {
                        let item = item?;
                        ensure!(
                            item.file_type()?.is_file() && !is_link(&item.metadata()?),
                            "Invalid history entry"
                        );
                        fs::copy(item.path(), cache.join(item.file_name()))?;
                        records.push(item.path());
                    }
                    fs::create_dir_all(new.parent().unwrap())?;
                }
                if copy || fs::hard_link(file, &temp).is_err() {
                    fs::copy(file, &temp)?;
                    fs::File::options()
                        .write(true)
                        .open(&temp)?
                        .set_modified(original.modified()?)?;
                }
                let now = fs::metadata(file)?;
                ensure!(
                    now.len() == original.len() && now.modified()? == original.modified()?,
                    "Source changed"
                );
                if has_history {
                    move_new(&cache, &new)?;
                }
                if let Err(err) = move_new(&temp, &target) {
                    if has_history {
                        move_new(&new, &cache)?;
                    }
                    return Err(err);
                }
                if !copy {
                    if let Err(err) = fs::remove_file(file) {
                        move_new(&target, &temp)?;
                        if has_history {
                            move_new(&new, &cache)?;
                        }
                        return Err(err.into());
                    }
                }
                completed.push(file);
                if has_history && !copy {
                    for entry in records {
                        fs::remove_file(entry)?;
                    }
                    fs::remove_dir(old)?;
                }
                Ok(())
            })();
            if let Err(error) = result {
                errors.push(json!({"file":file,"message":error.to_string()}))
            }
        }
        Ok(json!({"completed":completed,"conflicts":conflicts,"errors":errors}))
    }
}
fn key(p: &Path) -> String {
    let text = p.to_string_lossy();
    if cfg!(windows) {
        text.to_lowercase()
    } else {
        text.into_owned()
    }
}
pub fn move_new(from: &Path, to: &Path) -> Result<()> {
    #[cfg(windows)]
    {
        use windows::{core::HSTRING, Win32::Storage::FileSystem::MoveFileW};
        fn native(path: &Path) -> Result<HSTRING> {
            if path.as_os_str().len() < 248 {
                return Ok(HSTRING::from(path.as_os_str()));
            }
            let parent = fs::canonicalize(path.parent().context("No parent")?)?;
            Ok(HSTRING::from(
                parent
                    .join(path.file_name().context("No filename")?)
                    .as_os_str(),
            ))
        }
        let a = native(from)?;
        let b = native(to)?;
        for attempt in 0..=5 {
            // MoveFileW never replaces an existing target, including when the target is a folder.
            match unsafe { MoveFileW(&a, &b) } {
                Ok(()) => return Ok(()),
                Err(e) if attempt < 5 && matches!(e.code().0 as u32 & 0xffff, 5 | 32 | 33) => {
                    std::thread::sleep(Duration::from_millis(50 << attempt))
                }
                Err(e) => return Err(e.into()),
            }
        }
        unreachable!()
    }
    #[cfg(not(windows))]
    {
        ensure!(!to.try_exists()?, "Target exists");
        fs::rename(from, to)?;
        Ok(())
    }
}

fn stage_moves(parent: &Path, moves: &[(PathBuf, PathBuf)]) -> Result<()> {
    let stage = tempfile::Builder::new()
        .prefix(".ipm-")
        .tempdir_in(parent)?;
    let manifest = stage.path().join("rename.json");
    let steps:Vec<_>=moves.iter().enumerate().map(|(i,(a,b))|json!({
        "from":a.strip_prefix(parent).unwrap(),"to":b.strip_prefix(parent).unwrap(),"temporary":i.to_string()
    })).collect();
    fs::write(&manifest, serde_json::to_vec(&steps)?)?;
    // Never auto-delete staged originals, even on a panic or a failed rollback.
    let stage = stage.keep();
    let mut done = Vec::<(PathBuf, PathBuf)>::new();
    let result = (|| -> Result<()> {
        for (i, (from, _)) in moves.iter().enumerate() {
            let tmp = stage.join(i.to_string());
            move_new(from, &tmp)?;
            done.push((from.clone(), tmp));
        }
        for (i, (_, to)) in moves.iter().enumerate() {
            let tmp = stage.join(i.to_string());
            move_new(&tmp, to)?;
            done.push((tmp, to.clone()));
        }
        Ok(())
    })();
    if let Err(error) = &result {
        let mut failed = false;
        for (from, to) in done.iter().rev() {
            if move_new(to, from).is_err() {
                failed = true;
            }
        }
        if failed {
            bail!("{error}. Recovery manifest: {}", manifest.display())
        }
    }
    fs::remove_file(manifest)?;
    fs::remove_dir(stage)?;
    result
}
pub fn collage(dir: &Path, bytes: &[u8]) -> Result<PathBuf> {
    png(bytes)?;
    #[cfg(windows)]
    let stamp = {
        let t = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
        format!(
            "{:04}{:02}{:02}-{:02}{:02}{:02}",
            t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond
        )
    };
    #[cfg(not(windows))]
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)?
        .as_secs()
        .to_string();
    let staging = fs::canonicalize(dir)?;
    let mut staged = tempfile::NamedTempFile::new_in(&staging)?;
    staged.write_all(bytes)?;
    for i in 1.. {
        let n = if i == 1 {
            String::new()
        } else {
            format!("_{i}")
        };
        let file = dir.join(format!("collage_{stamp}{n}.png"));
        match staged.persist_noclobber(staging.join(file.file_name().unwrap())) {
            Ok(_) => return Ok(file),
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => staged = e.file,
            Err(e) => return Err(e.into()),
        }
    }
    unreachable!()
}
