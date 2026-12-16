import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { exiftool } from 'exiftool-vendored';
import type { ImageRecipe, EditableImage, ImageSaveMode } from '../types/image-edit.js';
import { pngChunks } from './png-text.js';
import { copyCropMetadata, jpegSegments, webpChunks } from './crop-metadata.js';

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
const pending = new Map<string, Promise<void>>();
interface CropDraft {
  revision: string;
  pixels: string;
  recipe: ImageRecipe;
}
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

export async function hasHistoryDirectory(file: string): Promise<boolean> {
  const dir = historyDir(file);
  try {
    for (const folder of [path.dirname(dir), dir]) {
      if (!(await fs.lstat(folder)).isDirectory()) throw new Error('Invalid image history folder: ' + folder);
    }
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

export async function hasEditHistory(file: string): Promise<boolean> {
  return await hasHistoryDirectory(file) && (await fs.readdir(historyDir(file))).length > 0;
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
    for (const { marker, bytes: segment } of jpegSegments(bytes)) {
      if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe) hash.update(segment);
    }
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

async function cropDraft(dir: string, revision: string, current: Buffer, mime: string) {
  const draft = await readOptional<CropDraft>(path.join(dir, 'crop.json'));
  return draft && (draft.revision === revision || draft.pixels === pixelKey(current, mime)) ? draft.recipe : null;
}

async function originalBytes(file: string, entry: Entry) {
  const bytes = await fs.readFile(path.join(historyDir(file), entry.original + '.original'));
  if (digest(bytes) !== entry.original) throw new Error('Original image backup failed verification');
  return bytes;
}

function canEdit(bytes: Buffer, mime: string) {
  if (mime === 'image/png') return !Array.from(pngChunks(bytes)).some((c) => c.type === 'acTL');
  if (mime === 'image/webp') return !Array.from(webpChunks(bytes)).some((c) => c.type === 'ANIM');
  return mime === 'image/jpeg';
}

export async function readEditableImage(file: string): Promise<EditableImage> {
  return withImageLock(file, async () => {
    const current = await fs.readFile(file);
    const revision = digest(current);
    const dir = historyDir(file);
    await finishPendingEdit(file, revision, current);
    const entry = await existingEntry(file, current, revision);
    const bytes = entry ? await originalBytes(file, entry) : current;
    const mime = mimeOf(file);
    const draft = await cropDraft(dir, revision, current, mime);
    return {
      bytes,
      revision,
      mime,
      editable: canEdit(bytes, mime),
      // With an applied edit, bytes are the original backup and a pending draft can override recipe.
      appliedSize: entry ? { width: entry.recipe.crop.width, height: entry.recipe.crop.height } : null,
      recipe: draft ?? entry?.recipe ?? null,
      hasUnappliedDraft: draft !== null,
    };
  });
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

export async function withImageLock<T>(file: string, run: () => Promise<T>) {
  const key = process.platform === 'win32' ? file.toLowerCase() : file;
  const previous = pending.get(key) ?? Promise.resolve();
  const result = previous.then(run);
  const settled = result.then(() => {}, () => {});
  pending.set(key, settled);
  try {
    return await result;
  } finally {
    if (pending.get(key) === settled) pending.delete(key);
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

export async function imageRevision(file: string) {
  return digest(await fs.readFile(file));
}

export async function verifyRevision(file: string, expected: string) {
  const bytes = await fs.readFile(file);
  if (digest(bytes) !== expected) throw new Error('Image changed on disk. Reopen it before saving.');
  return bytes;
}

async function keepMetadata(current: Buffer, rendered: Buffer, mime: string, recipe: ImageRecipe, tmp: string) {
  const { bytes, cleanup } = copyCropMetadata(current, rendered, mime, recipe.crop);
  await fs.writeFile(tmp, bytes, { flag: 'wx' });
  if (cleanup) {
    // The canvas already applied rotation. Old previews and geometry no longer describe the crop.
    await exiftool.write(tmp, {}, { writeArgs: [
      '-overwrite_original', '-Orientation=', '-XMP-tiff:Orientation=',
      '-ThumbnailImage=', '-PreviewImage=', '-XMP-xmp:Thumbnails=',
      '-ExifImageWidth=', '-ExifImageHeight=',
      '-IFD0:ImageWidth=', '-IFD0:ImageHeight=', '-XMP-tiff:ImageWidth=', '-XMP-tiff:ImageHeight=',
    ] });
  }
}

// Publish recovery information only after the replacement image is on disk.
async function finishPendingEdit(file: string, revision: string, current?: Buffer) {
  const dir = historyDir(file);
  const marker = path.join(dir, 'overwrite.json');
  const txn = await readOptional<{ input?: string; output: string; entry?: Entry }>(marker);
  if (!txn) return;
  const keep = txn.entry;
  // A metadata tool can update the published image before the next open finishes this transaction.
  const published = txn.output === revision ||
    (current && keep && txn.input !== revision && keep.pixels === pixelKey(current, mimeOf(file)));
  if (published) {
    const backup = keep ? keep.original + '.original' : null;
    if (keep) await atomicWrite(path.join(dir, 'edits.json'), JSON.stringify([keep]));
    for (const name of await fs.readdir(dir)) {
      const unusedBackup = /^[a-f0-9]{64}\.original$/.test(name) && name !== backup;
      if (name === 'crop.json' || (!keep && name === 'edits.json') || unusedBackup) {
        await fs.unlink(path.join(dir, name));
      }
    }
  }
  await fs.unlink(marker);
}

async function retainOriginal(file: string, current: Buffer, revision: string) {
  const previous = await existingEntry(file, current, revision);
  if (previous) {
    await originalBytes(file, previous);
    return previous.original;
  }
  await atomicWrite(path.join(historyDir(file), revision + '.original'), current);
  return revision;
}

export async function saveEditedImage(
  file: string,
  revision: string,
  recipe: ImageRecipe,
  image: Uint8Array,
  mode: ImageSaveMode = 'permanent'
) {
  return withImageLock(file, async () => {
    if (mode !== 'recoverable' && mode !== 'permanent') throw new Error('Invalid image save mode');
    validateRecipe(recipe);
    const current = await verifyRevision(file, revision);
    const mime = mimeOf(file);
    if (!canEdit(current, mime)) throw new Error('Unsupported animated or image format');
    const bytes = Buffer.from(image);
    const pixels = pixelKey(bytes, mime);
    const dir = historyDir(file);
    await finishPendingEdit(file, revision, current);
    await fs.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, randomUUID() + path.extname(file));
    try {
      await keepMetadata(current, bytes, mime, recipe, tmp);
      const encoded = await fs.readFile(tmp);
      if (pixelKey(encoded, mime) !== pixels) throw new Error('Image data changed while copying metadata');
      const output = digest(encoded);
      let entry: Entry | undefined;
      await verifyRevision(file, revision);
      if (mode === 'recoverable') {
        const original = await retainOriginal(file, current, revision);
        if (output !== original) entry = { original, output, pixels, recipe };
      }
      await atomicWrite(path.join(dir, 'overwrite.json'), JSON.stringify({ input: revision, output, entry }));
      await verifyRevision(file, revision);
      await fs.rename(tmp, file);
      await finishPendingEdit(file, output);
      return output;
    } finally {
      await fs.rm(tmp, { force: true });
    }
  });
}

export async function restoreEditedImage(file: string, revision: string) {
  return withImageLock(file, async () => {
    const current = await verifyRevision(file, revision);
    const dir = historyDir(file);
    await finishPendingEdit(file, revision, current);
    const entry = await existingEntry(file, current, revision);
    if (entry) {
      const bytes = await originalBytes(file, entry);
      await verifyRevision(file, revision);
      await atomicWrite(path.join(dir, 'overwrite.json'), JSON.stringify({ output: entry.original }));
      await atomicWrite(file, bytes);
      await finishPendingEdit(file, entry.original);
    } else if (!(await cropDraft(dir, revision, current, mimeOf(file)))) {
      throw new Error('Original is unavailable');
    }
    await fs.rm(path.join(dir, 'crop.json'), { force: true });
    return entry?.original ?? revision;
  });
}
