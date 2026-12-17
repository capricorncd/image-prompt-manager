use crate::{formats::*, metadata};
use anyhow::{bail, ensure, Context, Result};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

#[derive(Clone, Serialize, Deserialize)]
pub struct Crop {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Recipe {
    turns: u8,
    flipped: bool,
    portrait: bool,
    preset: String,
    crop: Crop,
}
#[derive(Serialize, Deserialize)]
struct Entry {
    original: String,
    output: String,
    pixels: String,
    recipe: Recipe,
}
#[derive(Deserialize)]
struct Draft {
    revision: String,
    #[serde(default)]
    pixels: String,
    recipe: Recipe,
}
#[derive(Serialize, Deserialize)]
struct Transaction {
    input: Option<String>,
    output: String,
    entry: Option<Entry>,
}

fn optional<T: DeserializeOwned>(path: &Path) -> Result<Option<T>> {
    match fs::read(path) {
        Ok(data) => Ok(Some(serde_json::from_slice(&data)?)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}
pub fn atomic(path: &Path, data: &[u8]) -> Result<()> {
    atomic_checked(path, data, None)
}
fn atomic_checked(path: &Path, data: &[u8], expected: Option<&str>) -> Result<()> {
    // Win32 moves need an extended path for deeply nested backup files.
    let parent = fs::canonicalize(path.parent().context("No parent")?)?;
    let target = parent.join(path.file_name().context("No filename")?);
    let mut tmp = tempfile::NamedTempFile::new_in(&parent)?;
    tmp.write_all(data)?;
    tmp.as_file().sync_all()?;
    if let Some(revision) = expected {
        verify(path, revision)?;
    }
    tmp.persist(target)?;
    Ok(())
}
fn remove_if_exists(path: &Path) -> Result<()> {
    if let Err(e) = fs::remove_file(path) {
        if e.kind() != std::io::ErrorKind::NotFound {
            return Err(e.into());
        }
    }
    Ok(())
}
pub fn dir(file: &Path) -> Result<PathBuf> {
    let parent = file
        .parent()
        .context("Missing folder")?
        .join(".image-prompt-manager");
    let name = file
        .file_name()
        .and_then(|n| n.to_str())
        .context("Invalid filename")?;
    let key = if cfg!(windows) {
        name.to_lowercase()
    } else {
        name.to_string()
    };
    let dir = parent.join(hash(key.as_bytes()));
    for path in [&parent, &dir] {
        match fs::symlink_metadata(path) {
            Ok(m) => ensure!(
                m.is_dir() && !crate::files::is_link(&m),
                "Invalid history directory"
            ),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
            Err(e) => return Err(e.into()),
        }
    }
    Ok(dir)
}
pub fn has(file: &Path) -> Result<bool> {
    let dir = dir(file)?;
    Ok(dir.is_dir() && fs::read_dir(dir)?.next().transpose()?.is_some())
}
fn backup(folder: &Path, original: &str) -> Result<Vec<u8>> {
    ensure!(
        original.len() == 64 && original.bytes().all(|b| b.is_ascii_hexdigit()),
        "Invalid original reference"
    );
    let data = fs::read(folder.join(format!("{original}.original")))?;
    ensure!(
        hash(&data) == original,
        "Original backup failed verification"
    );
    Ok(data)
}
fn verify(file: &Path, revision: &str) -> Result<Vec<u8>> {
    let bytes = fs::read(file)?;
    ensure!(
        hash(&bytes) == revision,
        "Image changed on disk. Reopen it before saving."
    );
    Ok(bytes)
}
fn finish(file: &Path, rev: &str, bytes: &[u8]) -> Result<()> {
    let folder = dir(file)?;
    let marker = folder.join("overwrite.json");
    let Some(tx) = optional::<Transaction>(&marker)? else {
        return Ok(());
    };
    let published = tx.output == rev
        || (tx.input.as_deref() != Some(rev)
            && match &tx.entry {
                Some(e) => e.pixels == pixel_key(bytes, mime(file))?,
                None => false,
            });
    if published {
        let journal = folder.join("edits.json");
        let mut keep = String::new();
        if let Some(entry) = tx.entry {
            keep = format!("{}.original", entry.original);
            atomic(&journal, &serde_json::to_vec(&[entry])?)?;
        } else {
            remove_if_exists(&journal)?;
        }
        remove_if_exists(&folder.join("crop.json"))?;
        for child in fs::read_dir(&folder)? {
            let child = child?;
            let name = child.file_name().to_string_lossy().to_string();
            if name != keep
                && name
                    .strip_suffix(".original")
                    .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            {
                fs::remove_file(child.path())?;
            }
        }
    }
    fs::remove_file(marker)?;
    Ok(())
}
fn existing(file: &Path, rev: &str, bytes: &[u8]) -> Result<Option<Entry>> {
    finish(file, rev, bytes)?;
    let Some(mut all) = optional::<Vec<Entry>>(&dir(file)?.join("edits.json"))? else {
        return Ok(None);
    };
    let index = if let Some(i) = all.iter().position(|e| e.output == rev) {
        Some(i)
    } else {
        let key = pixel_key(bytes, mime(file))?;
        all.iter().position(|e| e.pixels == key)
    };
    Ok(index
        .map(|i| all.swap_remove(i))
        .filter(|e| e.original != rev))
}
fn draft(file: &Path, rev: &str, bytes: &[u8]) -> Result<Option<Recipe>> {
    if let Some(old) = optional::<Draft>(&dir(file)?.join("crop.json"))? {
        if old.revision == rev || old.pixels == pixel_key(bytes, mime(file))? {
            return Ok(Some(old.recipe));
        }
    }
    Ok(None)
}
pub fn read(file: &Path) -> Result<(Value, Vec<u8>)> {
    let current = fs::read(file)?;
    let rev = hash(&current);
    let entry = existing(file, &rev, &current)?;
    let draft = draft(file, &rev, &current)?;
    let bytes = match &entry {
        Some(e) => backup(&dir(file)?, &e.original)?,
        None => current,
    };
    let size = entry
        .as_ref()
        .map(|e| json!({"width":e.recipe.crop.width,"height":e.recipe.crop.height}));
    let header = json!({"revision":rev,"mime":mime(file),"editable":editable(&bytes,mime(file))?,
        "appliedSize":size,"hasUnappliedDraft":draft.is_some(),"recipe":draft.or_else(||entry.map(|e|e.recipe))});
    Ok((header, bytes))
}

fn publish(file: &Path, rev: &str, data: &[u8], entry: Option<Entry>) -> Result<String> {
    let folder = dir(file)?;
    let output = hash(data);
    let tx = Transaction {
        input: Some(rev.to_string()),
        output: output.clone(),
        entry,
    };
    verify(file, rev)?;
    atomic(&folder.join("overwrite.json"), &serde_json::to_vec(&tx)?)?;
    atomic_checked(file, data, Some(rev))?;
    finish(file, &output, data)?;
    Ok(output)
}
pub fn save(file: &Path, rev: &str, recipe: Recipe, rendered: &[u8], mode: &str) -> Result<String> {
    let c = &recipe.crop;
    ensure!(
        recipe.turns < 4
            && c.width > 0
            && c.height > 0
            && matches!(
                recipe.preset.as_str(),
                "free" | "1:1" | "16:9" | "5:4" | "7:5" | "4:3" | "5:3" | "3:2"
            ),
        "Invalid crop"
    );
    ensure!(
        matches!(mode, "recoverable" | "permanent"),
        "Invalid save mode"
    );
    let current = verify(file, rev)?;
    let format = mime(file);
    ensure!(
        editable(&current, format)? && editable(rendered, format)?,
        "View only"
    );
    let key = pixel_key(rendered, format)?;
    let old = existing(file, rev, &current)?;
    let folder = dir(file)?;
    fs::create_dir_all(&folder)?;
    let (mut output, cleanup) = retain_metadata(&current, rendered, format, c.width, c.height)?;
    if cleanup {
        output = metadata::clean_geometry(file, &output)?;
    }
    ensure!(
        pixel_key(&output, format)? == key,
        "Image data changed during metadata transfer"
    );
    let mut entry = None;
    if mode == "recoverable" {
        let original = match old {
            Some(e) => {
                backup(&folder, &e.original)?;
                e.original
            }
            None => {
                atomic(&folder.join(format!("{rev}.original")), &current)?;
                rev.to_string()
            }
        };
        let digest = hash(&output);
        if digest != original {
            entry = Some(Entry {
                original,
                output: digest,
                pixels: key,
                recipe,
            });
        }
    }
    publish(file, rev, &output, entry)
}
pub fn restore(file: &Path, rev: &str) -> Result<String> {
    let current = verify(file, rev)?;
    if let Some(e) = existing(file, rev, &current)? {
        let original = backup(&dir(file)?, &e.original)?;
        publish(file, rev, &original, None)
    } else if draft(file, rev, &current)?.is_some() {
        fs::remove_file(dir(file)?.join("crop.json"))?;
        Ok(rev.to_owned())
    } else {
        bail!("Original is unavailable")
    }
}
