import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { exiftool } from 'exiftool-vendored';
import type { ImageRecipe, EditableImage } from '../types/image-edit.js';
import { pngChunks } from './png-text.js';

const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const formats: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
};
const inProgress = new Set<string>();
interface Entry {
  original: string;
  output: string;
  pixels: string;
  recipe: ImageRecipe;
}

async function readOptional<T>(filename: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(filename, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function historyDir(file: string) {
  const name = path.basename(file);
  return path.join(
    path.dirname(file),
    '.image-prompt-manager',
    digest(process.platform === 'win32' ? name.toLowerCase() : name)
  );
}

function mimeOf(file: string) {
  return formats[path.extname(file).toLowerCase()] ?? '';
}

function webpChunks(bytes: Buffer) {
  const output: { type: string; data: Buffer }[] = [];
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP')
    throw new Error('Invalid WebP');
  for (let i = 12; i < bytes.length; ) {
    const length = bytes.readUInt32LE(i + 4);
    if (i + 8 + length > bytes.length) throw new Error('Truncated WebP');
    output.push({ type: bytes.toString('ascii', i, i + 4), data: bytes.subarray(i + 8, i + 8 + length) });
    i += 8 + length + (length % 2);
  }
  return output;
}

// Key PNG history by image data as well as file digest so editing its prompt does not break restoration.
function pixelKey(bytes: Buffer, mime: string) {
  const hash = createHash('sha256');
  if (mime === 'image/png') {
    for (const c of pngChunks(bytes)) {
      if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'acTL', 'fcTL', 'fdAT'].includes(c.type))
        hash.update(bytes.subarray(c.start, c.end));
    }
  } else if (mime === 'image/webp') {
    for (const c of webpChunks(bytes))
      if (['VP8 ', 'VP8L', 'ALPH', 'ANMF'].includes(c.type)) hash.update(c.data);
  } else if (mime === 'image/jpeg') {
    if (bytes.readUInt16BE(0) !== 0xffd8) throw new Error('Invalid JPEG');
    let i = 2;
    while (i + 4 <= bytes.length) {
      if (bytes[i] !== 0xff) throw new Error('Invalid JPEG marker');
      while (bytes[i + 1] === 0xff) i++;
      const marker = bytes[i + 1];
      if (marker === 0xda) {
        hash.update(bytes.subarray(i));
        return hash.digest('hex');
      }
      const n = bytes.readUInt16BE(i + 2);
      if (n < 2 || i + 2 + n > bytes.length) throw new Error('Truncated JPEG');
      if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe) hash.update(bytes.subarray(i, i + 2 + n));
      i += 2 + n;
    }
    throw new Error('Missing JPEG scan');
  } else {
    hash.update(bytes);
  }
  return hash.digest('hex');
}

async function existingEntry(file: string, current: Buffer, revision: string) {
  const dir = historyDir(file);
  const journal = await readOptional<Entry[]>(path.join(dir, 'edits.json'));
  if (!journal) return null;
  const key = pixelKey(current, mimeOf(file));
  const entry = journal.find((e) => e.output === revision) ?? journal.find((e) => e.pixels === key);
  if (!entry || entry.original === revision) return null;
  if (!/^[a-f0-9]{64}$/.test(entry.original)) throw new Error('Invalid original reference');
  return entry;
}

async function originalBytes(file: string, entry: Entry) {
  const bytes = await fs.readFile(path.join(historyDir(file), entry.original + '.original'));
  if (digest(bytes) !== entry.original) throw new Error('Original image backup failed verification');
  return bytes;
}

function canEdit(bytes: Buffer, mime: string) {
  if (mime === 'image/png') return !Array.from(pngChunks(bytes)).some((c) => c.type === 'acTL');
  if (mime === 'image/webp') return !webpChunks(bytes).some((c) => c.type === 'ANIM');
  return mime === 'image/jpeg';
}

export async function readEditableImage(file: string): Promise<EditableImage> {
  const current = await fs.readFile(file);
  const revision = digest(current);
  const entry = await existingEntry(file, current, revision);
  const bytes = entry ? await originalBytes(file, entry) : current;
  const mime = mimeOf(file);
  return { bytes, revision, mime, editable: canEdit(bytes, mime), recipe: entry?.recipe ?? null };
}

async function atomicWrite(file: string, data: Buffer | string) {
  const tmp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
  try {
    await fs.writeFile(tmp, data, { flag: 'wx' });
    await fs.rename(tmp, file);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

async function withImageLock<T>(file: string, run: () => Promise<T>) {
  const key = process.platform === 'win32' ? file.toLowerCase() : file;
  if (inProgress.has(key)) throw new Error('Another edit is being saved.');
  inProgress.add(key);
  try {
    return await run();
  } finally {
    inProgress.delete(key);
  }
}

function validateRecipe(recipe: ImageRecipe) {
  if (
    !recipe ||
    !Number.isInteger(recipe.turns) ||
    recipe.turns < 0 ||
    recipe.turns > 3 ||
    typeof recipe.flipped !== 'boolean' ||
    typeof recipe.portrait !== 'boolean' ||
    !['free', '1:1', '16:9', '5:4', '7:5', '4:3', '5:3', '3:2'].includes(recipe.preset) ||
    !recipe.crop ||
    !['x', 'y', 'width', 'height'].every((k) =>
      Number.isSafeInteger(recipe.crop[k as keyof typeof recipe.crop])
    ) ||
    recipe.crop.x < 0 ||
    recipe.crop.y < 0 ||
    recipe.crop.width < 1 ||
    recipe.crop.height < 1
  )
    throw new Error('Invalid crop');
}

async function verifyRevision(file: string, expected: string) {
  const bytes = await fs.readFile(file);
  if (digest(bytes) !== expected) throw new Error('Image changed on disk. Reopen it before saving.');
  return bytes;
}

async function keepMetadata(file: string, current: Buffer, rendered: Buffer, tmp: string) {
  const mime = mimeOf(file);
  let needsExif = false;
  if (mime === 'image/png') {
    const old = Array.from(pngChunks(current));
    const chunks = Array.from(pngChunks(rendered));
    const end = chunks[chunks.length - 1];
    const text = old
      .filter((c) => ['tEXt', 'zTXt', 'iTXt'].includes(c.type))
      .map((c) => current.subarray(c.start, c.end));
    rendered = Buffer.concat([rendered.subarray(0, end.start), ...text, rendered.subarray(end.start)]);
    needsExif = old.some((c) => c.type === 'eXIf');
  } else if (mime === 'image/webp') {
    needsExif = webpChunks(current).some((c) => c.type === 'EXIF' || c.type === 'XMP ');
  } else {
    needsExif =
      current.includes(Buffer.from('Exif\0\0')) ||
      current.includes(Buffer.from('http://ns.adobe.com/')) ||
      current.includes(Buffer.from('Photoshop 3.0')) ||
      current.includes(Buffer.from([0xff, 0xfe]));
  }
  await fs.writeFile(tmp, rendered, { flag: 'wx' });
  if (needsExif) {
    await exiftool.write(
      tmp,
      {},
      {
        writeArgs: [
          '-overwrite_original',
          '-TagsFromFile',
          file,
          '-EXIF:all',
          '-XMP:all',
          '-IPTC:all',
          '-Comment',
          '-Orientation=',
          '-XMP-tiff:Orientation=',
          '-ThumbnailImage=',
          '-PreviewImage=',
          '-ExifImageWidth=',
          '-ExifImageHeight=',
        ],
      }
    );
  }
}

export async function saveEditedImage(
  file: string,
  revision: string,
  recipe: ImageRecipe,
  image: Uint8Array
) {
  return withImageLock(file, async () => {
    validateRecipe(recipe);
    const current = await verifyRevision(file, revision);
    const mime = mimeOf(file);
    if (!canEdit(current, mime)) throw new Error('Unsupported animated or image format');
    const bytes = Buffer.from(image);
    pixelKey(bytes, mime); // fail before publishing an unexpected encoder format
    const dir = historyDir(file);
    await fs.mkdir(dir, { recursive: true });
    const previous = await existingEntry(file, current, revision);
    if (previous) await originalBytes(file, previous);
    const original = previous?.original ?? revision;
    if (!previous) await atomicWrite(path.join(dir, original + '.original'), current);
    const tmp = path.join(dir, randomUUID() + path.extname(file));
    try {
      await keepMetadata(file, current, bytes, tmp);
      const output = await fs.readFile(tmp);
      const entry: Entry = { original, output: digest(output), pixels: pixelKey(output, mime), recipe };
      await verifyRevision(file, revision);
      // Both versions remain resolvable across an interruption between these two renames.
      await atomicWrite(path.join(dir, 'edits.json'), JSON.stringify(previous ? [entry, previous] : [entry]));
      await fs.rename(tmp, file);
      return entry.output;
    } finally {
      await fs.rm(tmp, { force: true });
    }
  });
}

export async function restoreEditedImage(file: string, revision: string) {
  return withImageLock(file, async () => {
    const current = await verifyRevision(file, revision);
    const entry = await existingEntry(file, current, revision);
    if (!entry) throw new Error('Original is unavailable');
    const bytes = await originalBytes(file, entry);
    await verifyRevision(file, revision);
    await atomicWrite(file, bytes);
    return entry.original;
  });
}
