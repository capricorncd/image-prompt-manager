use crate::formats::*;
use anyhow::{bail, ensure, Context, Result};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

fn tool_path() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    let base = exe.parent().context("No resource directory")?;
    let folder = if cfg!(test) {
        base.parent().unwrap()
    } else {
        base
    };
    #[cfg(target_os = "macos")]
    {
        let resources = if folder.ends_with("MacOS") {
            folder.parent().context("Missing bundle contents")?.join("Resources")
        } else {
            folder.to_owned()
        };
        Ok(resources.join("exiftool/exiftool"))
    }
    #[cfg(not(target_os = "macos"))]
    Ok(folder.join("exiftool/exiftool.exe"))
}

// Encode paths via stdin and field values via files, never as command-line options.
fn exif(file: &Path, args: &[String]) -> Result<Vec<u8>> {
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut perl = Command::new("/usr/bin/perl");
        perl.arg(tool_path()?);
        perl
    };
    #[cfg(not(target_os = "macos"))]
    let mut cmd = Command::new(tool_path()?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut input = String::new();
    for arg in args
        .iter()
        .map(String::as_str)
        .chain(std::iter::once(file.to_str().context("Invalid path")?))
    {
        ensure!(
            !arg.contains(['\n', '\r', '\0']),
            "Invalid metadata argument"
        );
        input.push_str(arg);
        input.push('\n');
    }
    let mut child = cmd
        .args(["-config", "", "-charset", "filename=UTF8", "-@", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("Cannot start ExifTool")?;
    child.stdin.take().unwrap().write_all(input.as_bytes())?;
    let result = child.wait_with_output()?;
    ensure!(
        result.status.success(),
        "ExifTool: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    Ok(result.stdout)
}

fn read_tags(file: &Path) -> Result<Map<String, Value>> {
    let bytes = exif(
        file,
        &[
            "-json".into(),
            "-G1".into(),
            "-n".into(),
            "-a".into(),
            "-struct".into(),
        ],
    )?;
    let tags: Vec<Map<String, Value>> = serde_json::from_slice(&bytes)?;
    tags.into_iter().next().context("Missing metadata")
}
fn tag_for(file: &Path) -> Option<&'static str> {
    match mime(file) {
        "image/jpeg" | "image/webp" | "image/tiff" => Some("XMP-dc:Description"),
        "image/gif" => Some("File:Comment"),
        _ => None,
    }
}
fn caption<'a>(file: &Path, raw: &'a Map<String, Value>) -> Option<&'a Value> {
    let tag = tag_for(file)?;
    raw.get(tag).or_else(|| {
        if mime(file) == "image/gif" {
            raw.get("GIF:Comment")
        } else {
            None
        }
    })
}
pub fn read(file: &Path) -> Result<Value> {
    let bytes = fs::read(file)?;
    let mut data = json!({"revision":hash(&bytes)});
    let mut tags = Map::new();
    let format = mime(file);
    match read_tags(file) {
        Ok(raw) => {
            for (k, v) in &raw {
                let name = k.rsplit(':').next().unwrap_or(k);
                tags.insert(name.to_string(), v.clone());
            }
            if tag_for(file).is_some() {
                match caption(file, &raw) {
                    None => data["envelope"] = json!(""),
                    Some(Value::String(s)) if s.is_empty() || s.trim_start().starts_with('{') => {
                        data["envelope"] = json!(s)
                    }
                    _ => {} // preserve existing human captions
                }
            }
        }
        Err(e) => {
            tags.insert("ExifToolError".into(), json!(format!("{e:#}")));
            if tag_for(file).is_some() {
                data["timelineError"] = json!(format!("{e:#}"));
            }
        }
    }
    if format == "image/png" {
        if bytes.len() >= 24 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            tags.insert(
                "ImageWidth".into(),
                json!(u32::from_be_bytes(bytes[16..20].try_into()?)),
            );
            tags.insert(
                "ImageHeight".into(),
                json!(u32::from_be_bytes(bytes[20..24].try_into()?)),
            );
        }
        match fields(&bytes) {
            Ok(values) => {
                if let Some(p) = values.get("parameters") {
                    tags.insert("Parameters".into(), p.clone());
                }
                data["fields"] = Value::Object(values);
            }
            Err(e) => data["timelineError"] = json!(e.to_string()),
        }
    }
    tags.insert("FileSize".into(), json!(bytes.len()));
    data["tags"] = Value::Object(tags);
    Ok(data)
}

pub fn clean_geometry(file: &Path, rendered: &[u8]) -> Result<Vec<u8>> {
    let stage = tempfile::Builder::new()
        .prefix(".ipm-")
        .tempdir_in(file.parent().unwrap())?;
    let image = stage
        .path()
        .join("image")
        .with_extension(file.extension().unwrap());
    fs::write(&image, rendered)?;
    let flags = [
        "-overwrite_original",
        "-Orientation=",
        "-XMP-tiff:Orientation=",
        "-ThumbnailImage=",
        "-PreviewImage=",
        "-XMP-xmp:Thumbnails=",
        "-ExifImageWidth=",
        "-ExifImageHeight=",
        "-IFD0:ImageWidth=",
        "-IFD0:ImageHeight=",
        "-XMP-tiff:ImageWidth=",
        "-XMP-tiff:ImageHeight=",
    ];
    exif(&image, &flags.map(str::to_owned))?;
    Ok(fs::read(&image)?)
}
#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct Change {
    parameters: Option<String>,
    comment: Option<String>,
    fields: Option<BTreeMap<String, String>>,
    envelope: Option<String>,
}
fn add_tag(args: &mut Vec<String>, stage: &Path, tag: &str, value: &str) -> Result<()> {
    if value.is_empty() {
        args.push(format!("-{tag}="));
    } else {
        let data = stage.join(format!("tag-{}.txt", args.len()));
        fs::write(&data, value)?;
        args.push(format!("-{tag}<={}", data.display()));
    }
    Ok(())
}
pub fn write(
    file: &Path,
    target: &Path,
    expected: Option<&str>,
    change: Change,
    replace: bool,
) -> Result<()> {
    let original = fs::read(file)?;
    let rev = hash(&original);
    ensure!(
        expected.is_none_or(|r| r == rev),
        "Image changed on disk. Reopen it before saving."
    );
    let stage = tempfile::Builder::new()
        .prefix(".ipm-")
        .tempdir_in(target.parent().context("No folder")?)?;
    let image = stage
        .path()
        .join("image")
        .with_extension(file.extension().unwrap());
    let mut args = vec!["-overwrite_original".to_string()];
    let mut changes = change.fields.unwrap_or_default();
    let format = mime(file);
    if let Some(value) = &change.parameters {
        if format == "image/png" {
            changes.insert("parameters".into(), value.clone());
        } else {
            add_tag(&mut args, stage.path(), "Parameters", value)?;
        }
    }
    if let Some(comment) = &change.comment {
        if !comment.is_empty()
            || format != "image/png"
            || png(&original)?.iter().any(|c| c.kind == b"eXIf")
        {
            add_tag(&mut args, stage.path(), "UserComment", comment)?;
        }
    }
    if let Some(value) = &change.envelope {
        ensure!(
            format != "image/jpeg" || value.len() <= 65000,
            "JPEG XMP limit exceeded"
        );
        let tag = tag_for(file).context("Unsupported Timeline format")?;
        if let Some(old) = caption(file, &read_tags(file)?) {
            ensure!(
                old.as_str()
                    .is_some_and(|s| s.is_empty() || s.trim_start().starts_with('{')),
                "Existing caption is not a Timeline record"
            );
        }
        add_tag(&mut args, stage.path(), tag, value)?;
    }
    if !changes.is_empty() {
        ensure!(format == "image/png", "Expected PNG");
        fields(&original)?;
        fs::write(&image, update_png(&original, &changes)?)?;
    } else {
        fs::write(&image, &original)?;
    }
    if args.len() > 1 {
        exif(&image, &args)?;
    }
    if let Some(value) = change.envelope {
        let raw = read_tags(&image)?;
        let actual = caption(&image, &raw)
            .and_then(Value::as_str)
            .context("Timeline metadata verification failed")?;
        ensure!(
            serde_json::from_str::<Value>(actual)? == serde_json::from_str::<Value>(&value)?,
            "Timeline metadata changed"
        );
    }
    if !changes.is_empty() {
        let written = fields(&fs::read(&image)?)?;
        for (k, v) in &changes {
            ensure!(
                written.get(k).and_then(Value::as_str) == Some(v),
                "PNG verification failed: {k}"
            );
        }
    }
    ensure!(hash(&fs::read(file)?) == rev, "Source changed while saving");
    if replace {
        fs::rename(&image, target)?;
    } else if target.try_exists()? {
        bail!("Already exists: {}", target.display())
    } else {
        crate::files::move_new(&image, target)?;
    }
    Ok(())
}
