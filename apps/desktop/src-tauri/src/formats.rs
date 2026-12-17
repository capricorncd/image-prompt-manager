use anyhow::{bail, ensure, Context, Result};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, io::Read, path::Path};

pub fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub fn mime(p: &Path) -> &'static str {
    match p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "gif" => "image/gif",
        "tiff" | "tif" => "image/tiff",
        _ => "",
    }
}
fn be(b: &[u8]) -> u32 {
    u32::from_be_bytes(b[..4].try_into().unwrap())
}
const SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";
pub struct Chunk<'a> {
    pub kind: &'a [u8],
    pub body: &'a [u8],
    pub raw: &'a [u8],
}
impl Chunk<'_> {
    fn text(&self) -> bool {
        matches!(self.kind, b"tEXt" | b"iTXt" | b"zTXt")
    }
    fn key(&self) -> Option<&str> {
        if !self.text() {
            return None;
        }
        let n = self.body.iter().position(|c| *c == 0)?;
        if (1..=79).contains(&n) {
            std::str::from_utf8(&self.body[..n]).ok()
        } else {
            None
        }
    }
    fn value(&self, key: &str) -> Result<String> {
        let n = self.raw.len();
        ensure!(
            crc32fast::hash(&self.raw[4..n - 4]) == be(&self.raw[n - 4..]),
            "PNG checksum mismatch: {key}"
        );
        let mut bytes = &self.body[key.len() + 1..];
        let compressed = match self.kind {
            b"zTXt" => {
                ensure!(bytes.first() == Some(&0), "Invalid zTXt");
                bytes = &bytes[1..];
                true
            }
            b"iTXt" => {
                ensure!(
                    bytes.len() >= 4 && bytes[0] <= 1 && bytes[1] == 0,
                    "Invalid iTXt"
                );
                let flag = bytes[0] == 1;
                bytes = &bytes[2..];
                for _ in 0..2 {
                    bytes = &bytes[bytes
                        .iter()
                        .position(|b| *b == 0)
                        .context("Invalid iTXt header")?
                        + 1..];
                }
                flag
            }
            _ => false,
        };
        let mut buf = Vec::new();
        if compressed {
            const LIMIT: u64 = 64 * 1024 * 1024;
            flate2::read::ZlibDecoder::new(bytes)
                .take(LIMIT + 1)
                .read_to_end(&mut buf)?;
            ensure!(buf.len() <= LIMIT as usize, "PNG metadata too large");
            bytes = &buf;
        }
        Ok(if self.kind == b"iTXt" {
            String::from_utf8(bytes.to_vec())?
        } else {
            bytes.iter().copied().map(char::from).collect()
        })
    }
}
pub fn png(bytes: &[u8]) -> Result<Vec<Chunk<'_>>> {
    let mut rest = bytes
        .strip_prefix(SIGNATURE)
        .context("Invalid PNG signature")?;
    let mut out = vec![];
    let mut data = false;
    while rest.len() >= 12 {
        let n = be(rest) as usize + 12;
        let raw = rest.get(..n).context("Truncated PNG chunk")?;
        let kind = &raw[4..8];
        if out.is_empty() {
            ensure!(kind == b"IHDR" && n == 25, "Missing PNG header");
        }
        if kind == b"IDAT" {
            data = true;
        }
        out.push(Chunk {
            raw,
            kind,
            body: &raw[8..n - 4],
        });
        rest = &rest[n..];
        if kind == b"IEND" {
            ensure!(rest.is_empty() && n == 12 && data, "Invalid PNG data");
            return Ok(out);
        }
    }
    bail!("Missing PNG ending")
}
pub fn fields(bytes: &[u8]) -> Result<Map<String, Value>> {
    let mut map = Map::new();
    for c in png(bytes)? {
        if let Some(
            k @ ("ImageAssetMetadata" | "GenerationPrompt" | "generation_prompt" | "Description"
            | "description" | "ImageDescription" | "parameters" | "prompt"),
        ) = c.key()
        {
            map.insert(k.to_string(), Value::String(c.value(k)?));
        }
    }
    Ok(map)
}
pub fn update_png(bytes: &[u8], changes: &BTreeMap<String, String>) -> Result<Vec<u8>> {
    let mut out = SIGNATURE.to_vec();
    let mut inserted = false;
    for c in png(bytes)? {
        if c.key().is_some_and(|k| changes.contains_key(k)) {
            continue;
        }
        if !inserted && c.kind == b"IDAT" {
            for (k, v) in changes {
                ensure!(
                    matches!(
                        k.as_str(),
                        "ImageAssetMetadata" | "GenerationPrompt" | "Description" | "parameters"
                    ),
                    "Unsupported PNG field"
                );
                let length = u32::try_from(k.len() + 5 + v.len())?;
                out.extend(length.to_be_bytes());
                let start = out.len();
                out.extend(b"iTXt");
                out.extend(k.as_bytes());
                out.extend([0; 5]);
                out.extend(v.as_bytes());
                out.extend(crc32fast::hash(&out[start..]).to_be_bytes());
            }
            inserted = true;
        }
        out.extend(c.raw);
    }
    Ok(out)
}
fn jpeg(bytes: &[u8]) -> Result<Vec<(u8, &[u8])>> {
    let mut rest = bytes.strip_prefix(&[0xff, 0xd8]).context("Invalid JPEG")?;
    let mut segments = vec![];
    while rest.len() >= 4 {
        ensure!(rest[0] == 255, "Invalid JPEG marker");
        if rest[1] == 255 {
            rest = &rest[1..];
            continue;
        }
        if rest[1] == 0xda {
            segments.push((0xda, rest));
            return Ok(segments);
        }
        let len = u16::from_be_bytes([rest[2], rest[3]]) as usize + 2;
        ensure!(len >= 4 && len <= rest.len(), "Invalid JPEG length");
        segments.push((rest[1], &rest[..len]));
        rest = &rest[len..];
    }
    bail!("Missing JPEG scan")
}
fn webp(bytes: &[u8]) -> Result<Vec<Chunk<'_>>> {
    ensure!(
        bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        "Invalid WebP"
    );
    let mut rest = &bytes[12..];
    let mut out = vec![];
    while !rest.is_empty() {
        ensure!(rest.len() >= 8, "Invalid WebP chunk");
        let n = u32::from_le_bytes(rest[4..8].try_into()?) as usize;
        let raw = rest.get(..8 + n + n % 2).context("Truncated WebP")?;
        out.push(Chunk {
            kind: &raw[..4],
            body: &raw[8..8 + n],
            raw,
        });
        rest = &rest[raw.len()..];
    }
    ensure!(
        out.iter()
            .any(|c| matches!(c.kind, b"VP8 " | b"VP8L" | b"ANMF")),
        "Missing WebP image"
    );
    Ok(out)
}
pub fn editable(bytes: &[u8], mime: &str) -> Result<bool> {
    Ok(match mime {
        "image/png" => !png(bytes)?.iter().any(|c| c.kind == b"acTL"),
        "image/webp" => !webp(bytes)?.iter().any(|c| c.kind == b"ANIM"),
        "image/jpeg" => true,
        _ => false,
    })
}
// Keep the original hash boundaries so earlier edits survive a metadata-only change.
pub fn pixel_key(bytes: &[u8], mime: &str) -> Result<String> {
    let mut h = Sha256::new();
    match mime {
        "image/png" => {
            for c in png(bytes)? {
                if matches!(
                    c.kind,
                    b"IHDR" | b"PLTE" | b"tRNS" | b"IDAT" | b"acTL" | b"fcTL" | b"fdAT"
                ) {
                    h.update(c.raw)
                }
            }
        }
        "image/webp" => {
            for c in webp(bytes)? {
                if matches!(c.kind, b"VP8 " | b"VP8L" | b"ALPH" | b"ANMF") {
                    h.update(c.body)
                }
            }
        }
        "image/jpeg" => {
            for (m, s) in jpeg(bytes)? {
                if !matches!(m, 0xe0..=0xef | 0xfe) {
                    h.update(s)
                }
            }
        }
        _ => h.update(bytes),
    }
    Ok(format!("{:x}", h.finalize()))
}
fn geometry(b: &[u8]) -> bool {
    let text = String::from_utf8_lossy(b);
    [
        ":Orientation",
        ":ImageWidth",
        ":ImageHeight",
        ":ImageLength",
        ":PixelXDimension",
        ":PixelYDimension",
        ":Thumbnails",
    ]
    .iter()
    .any(|k| text.contains(k))
}
pub fn retain_metadata(
    old: &[u8],
    new: &[u8],
    mime: &str,
    width: u32,
    height: u32,
) -> Result<(Vec<u8>, bool)> {
    let mut out = vec![];
    let mut cleanup = false;
    match mime {
        "image/png" => {
            let source = png(old)?;
            let mut insert = true;
            out.extend(SIGNATURE);
            for c in png(new)? {
                if c.text() || c.kind == b"eXIf" {
                    continue;
                }
                if insert && c.kind == b"IDAT" {
                    for s in &source {
                        if s.text() || s.kind == b"eXIf" {
                            cleanup |= s.kind == b"eXIf"
                                || s.key()
                                    .is_some_and(|k| k.starts_with("XML:") && geometry(s.body));
                            out.extend(s.raw);
                        }
                    }
                    insert = false;
                }
                out.extend(c.raw);
            }
        }
        "image/jpeg" => {
            let mut meta = vec![];
            for (m, s) in jpeg(old)? {
                if matches!(m, 0xe1 | 0xed | 0xfe) {
                    cleanup |= m == 0xe1 && (s[4..].starts_with(b"Exif") || geometry(s));
                    meta.push(s);
                }
            }
            out.extend([0xff, 0xd8]);
            for (m, s) in jpeg(new)? {
                if matches!(m, 0xe1 | 0xed | 0xfe) {
                    continue;
                }
                if m != 0xe0 {
                    for segment in meta.drain(..) {
                        out.extend(segment)
                    }
                }
                out.extend(s);
            }
        }
        "image/webp" => {
            let mut flags = 0u8;
            let mut meta = vec![];
            for c in webp(old)? {
                if matches!(c.kind, b"EXIF" | b"XMP ") {
                    flags |= if c.kind == b"EXIF" { 8 } else { 4 };
                    cleanup |= c.kind == b"EXIF" || geometry(c.body);
                    meta.push(c.raw);
                }
            }
            if meta.is_empty() {
                return Ok((new.to_vec(), false));
            }
            out.extend(b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0");
            out.extend(&(width - 1).to_le_bytes()[..3]);
            out.extend(&(height - 1).to_le_bytes()[..3]);
            for c in webp(new)? {
                if matches!(c.kind, b"EXIF" | b"XMP " | b"VP8X") {
                    continue;
                }
                if c.kind == b"ICCP" {
                    flags |= 0x20;
                }
                if c.kind == b"ALPH"
                    || (c.kind == b"VP8L" && c.body.get(4).is_some_and(|v| v & 16 != 0))
                {
                    flags |= 16;
                }
                out.extend(c.raw);
            }
            out[20] = flags;
            for m in meta {
                out.extend(m)
            }
            let n = u32::try_from(out.len() - 8)?;
            out[4..8].copy_from_slice(&n.to_le_bytes());
        }
        _ => bail!("Unsupported image format"),
    }
    Ok((out, cleanup))
}
