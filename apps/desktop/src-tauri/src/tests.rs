use super::{
    files::{self, Library},
    formats::*,
    history, metadata,
};
use anyhow::Result;
use serde_json::json;
use std::{fs, io::Write, path::PathBuf};

fn fixture() -> Result<(tempfile::TempDir, PathBuf, Library)> {
    let tmp = tempfile::tempdir()?;
    let root = dunce::canonicalize(tmp.path())?;
    let mut library = Library::default();
    library.add(&root).unwrap();
    Ok((tmp, root, library))
}

fn png_sample(red: u8) -> Vec<u8> {
    fn chunk(out: &mut Vec<u8>, name: &[u8; 4], body: &[u8]) {
        out.extend((body.len() as u32).to_be_bytes());
        let start = out.len();
        out.extend(name);
        out.extend(body);
        out.extend(crc32fast::hash(&out[start..]).to_be_bytes());
    }
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    chunk(&mut out, b"IHDR", &[0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
    chunk(&mut out, b"tEXt", b"workflow\0{\"key\":123}");
    let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
    encoder.write_all(&[0, red, 50, 200]).unwrap();
    chunk(&mut out, b"IDAT", &encoder.finish().unwrap());
    chunk(&mut out, b"IEND", &[]);
    out
}
fn recipe() -> history::Recipe {
    serde_json::from_value(
        json!({"turns":1,"flipped":false,"portrait":true,"preset":"free",
        "crop":{"x":0,"y":0,"width":1,"height":1}}),
    )
    .unwrap()
}

#[test]
fn png_fields_workflow_and_pixels_roundtrip() -> Result<()> {
    let (_tmp, dir, _lib) = fixture()?;
    let file = dir.join("测试 01.png");
    let original = png_sample(24);
    fs::write(&file, &original)?;
    let record = r#"{"asset_type":"角色","setting_description":"夜景"}"#;
    let change = serde_json::from_value(
        json!({"fields":{"ImageAssetMetadata":record,"Description":"夜景","GenerationPrompt":"a\nb"},"parameters":"test\nSteps: 20"}),
    )?;
    metadata::write(&file, &file, Some(&hash(&original)), change, true)?;
    let written = fs::read(&file)?;
    assert_eq!(
        pixel_key(&written, mime(&file))?,
        pixel_key(&original, mime(&file))?
    );
    assert!(png(&written)?
        .iter()
        .any(|c| c.body == b"workflow\0{\"key\":123}"));
    let snap = metadata::read(&file)?;
    assert_eq!(snap["fields"]["ImageAssetMetadata"], record);
    assert_eq!(snap["fields"]["GenerationPrompt"], "a\nb");
    assert_eq!(snap["tags"]["Parameters"], "test\nSteps: 20");
    assert!(metadata::write(
        &file,
        &file,
        Some(&hash(&original)),
        Default::default(),
        true
    )
    .is_err());
    assert_eq!(fs::read(&file)?, written);
    Ok(())
}

#[test]
fn disk_edit_metadata_revision_and_restore() -> Result<()> {
    let (_tmp, dir, _lib) = fixture()?;
    let file = dir.join("图.png");
    let original = update_png(
        &png_sample(6),
        &[("Description".into(), "初稿".into())].into(),
    )?;
    fs::write(&file, &original)?;
    let rev = history::save(
        &file,
        &hash(&original),
        recipe(),
        &png_sample(9),
        "recoverable",
    )?;
    assert_ne!(rev, hash(&original));
    assert_eq!(fields(&fs::read(&file)?)?["Description"], "初稿");
    let change = serde_json::from_value(json!({"fields":{"Description":"二稿"}}))?;
    metadata::write(&file, &file, Some(&rev), change, true)?;
    let (header, bytes) = history::read(&file)?;
    assert_eq!(bytes, original);
    assert_eq!(header["recipe"]["turns"], 1);
    assert!(history::restore(&file, &rev).is_err());
    let next = history::save(
        &file,
        header["revision"].as_str().unwrap(),
        recipe(),
        &png_sample(7),
        "recoverable",
    )?;
    assert_eq!(history::restore(&file, &next)?, hash(&original));
    assert_eq!(fs::read(&file)?, original);
    assert!(!history::has(&file)?);
    Ok(())
}

#[test]
fn refuse_corrupt_backup_and_stale_writes() -> Result<()> {
    let (_tmp, dir, _lib) = fixture()?;
    let file = dir.join("pic.png");
    let original = png_sample(1);
    fs::write(&file, &original)?;
    let rev = history::save(
        &file,
        &hash(&original),
        recipe(),
        &png_sample(9),
        "recoverable",
    )?;
    let before = fs::read(&file)?;
    fs::write(
        history::dir(&file)?.join(format!("{}.original", hash(&original))),
        b"bad",
    )?;
    assert!(history::restore(&file, &rev).is_err());
    assert!(history::save(
        &file,
        &hash(&original),
        recipe(),
        &png_sample(2),
        "permanent"
    )
    .is_err());
    assert_eq!(fs::read(&file)?, before);
    Ok(())
}

#[test]
fn permanent_save_clears_recovery() -> Result<()> {
    let (_tmp, dir, _lib) = fixture()?;
    let file = dir.join("pic.png");
    let original = png_sample(1);
    fs::write(&file, &original)?;
    let rev = history::save(
        &file,
        &hash(&original),
        recipe(),
        &png_sample(2),
        "recoverable",
    )?;
    let done = history::save(&file, &rev, recipe(), &png_sample(3), "permanent")?;
    assert!(!history::has(&file)?);
    assert!(history::restore(&file, &done).is_err());
    Ok(())
}

#[test]
fn cyclic_rename_moves_original_and_blocks_collisions() -> Result<()> {
    let (_tmp, dir, lib) = fixture()?;
    let a = dir.join("a_0001.png");
    let b = dir.join("a_0002.png");
    fs::write(&a, png_sample(1))?;
    fs::write(&b, png_sample(2))?;
    history::save(
        &a,
        &hash(&png_sample(1)),
        recipe(),
        &png_sample(3),
        "recoverable",
    )?;
    assert!(lib.rename(std::slice::from_ref(&b), "a").is_err());
    assert_eq!(lib.rename(&[b.clone(), a.clone()], "a")?.len(), 2);
    assert_eq!(fs::read(&a)?, png_sample(2));
    assert_eq!(history::read(&b)?.1, png_sample(1));
    assert!(!history::has(&a)?);
    Ok(())
}

#[test]
fn copy_move_history_and_skip_conflicts() -> Result<()> {
    let (_tmp, dir, mut lib) = fixture()?;
    let file = dir.join("a.png");
    let dest = dir.join("目标");
    let other = dir.join("move");
    for path in [&dest, &other] {
        fs::create_dir(path)?;
        lib.add(path).unwrap();
    }
    let target = dest.join("a.png");
    fs::write(&file, png_sample(1))?;
    let rev = history::save(
        &file,
        &hash(&png_sample(1)),
        recipe(),
        &png_sample(2),
        "recoverable",
    )?;
    let files = std::slice::from_ref(&file);
    assert_eq!(lib.transfer(files, &dest, true)?["completed"], json!(files));
    assert_eq!(history::read(&target)?.1, png_sample(1));
    assert_eq!(
        lib.transfer(files, &dest, false)?["conflicts"],
        json!(files)
    );
    assert_eq!(
        lib.transfer(files, &other, false)?["completed"],
        json!(files)
    );
    assert!(!file.exists() && !history::has(&file)?);
    history::restore(&other.join("a.png"), &rev)?;
    assert_eq!(hash(&fs::read(&target)?), rev);
    Ok(())
}

#[test]
fn restrict_paths_and_save_unique_collages() -> Result<()> {
    let (_tmp, dir, mut lib) = fixture()?;
    let sub = dir.join("sub");
    fs::create_dir(&sub)?;
    let file = sub.join("a.png");
    fs::write(&file, png_sample(1))?;
    assert!(lib.image(&file).is_err());
    lib.add(&sub).unwrap();
    assert!(lib.save_path(&file, "../oops").is_err());
    assert!(lib.save_path(&file, "NUL").is_err());
    let moved = lib.rename_dir(&sub, "renamed")?;
    lib.image(&moved.join("a.png"))?;
    let one = files::collage(&dir, &png_sample(1))?;
    let two = files::collage(&dir, &png_sample(2))?;
    assert_ne!(one, two);
    assert_eq!(fs::read(one)?, png_sample(1));
    assert!(files::collage(&dir, b"invalid").is_err());
    Ok(())
}

#[cfg(windows)]
#[test]
fn locked_image_rolls_back_earlier_moves() -> Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    let (_tmp, dir, lib) = fixture()?;
    let a = dir.join("first.png");
    let b = dir.join("locked.png");
    fs::write(&a, png_sample(4))?;
    fs::write(&b, png_sample(5))?;
    let _locked = fs::File::options().read(true).share_mode(1).open(&b)?;
    assert!(lib.rename(&[a.clone(), b.clone()], "album").is_err());
    assert_eq!(fs::read(&a)?, png_sample(4));
    assert_eq!(fs::read(&b)?, png_sample(5));
    assert_eq!(fs::read_dir(&dir)?.count(), 2);
    Ok(())
}

#[test]
fn interrupted_publish_and_legacy_draft_reopen() -> Result<()> {
    let (_tmp, dir, _lib) = fixture()?;
    let file = dir.join("Photo.png");
    let original = png_sample(1);
    let edited = png_sample(2);
    let folder = history::dir(&file)?;
    fs::create_dir_all(&folder)?;
    fs::write(&file, &edited)?;
    fs::write(
        folder.join(format!("{}.original", hash(&original))),
        &original,
    )?;
    let pending = json!({
        "input": hash(&original), "output":hash(&edited),
        "entry":{"output":hash(&edited),"original":hash(&original),
                 "pixels":pixel_key(&edited,mime(&file))?,"recipe":recipe()}
    });
    fs::write(folder.join("overwrite.json"), serde_json::to_vec(&pending)?)?;
    assert_eq!(history::read(&file)?.1, original);
    assert!(!folder.join("overwrite.json").exists());
    history::restore(&file, &hash(&edited))?;
    let draft = json!({"revision":hash(&original),"recipe":recipe()});
    fs::write(folder.join("crop.json"), serde_json::to_vec(&draft)?)?;
    assert_eq!(history::read(&file)?.0["hasUnappliedDraft"], true);
    history::restore(&file, &hash(&original))?;
    assert!(!history::has(&file)?);
    Ok(())
}
