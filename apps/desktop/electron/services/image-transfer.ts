import { constants } from 'node:fs';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import type { TransferResult } from '../../shared/image-transfer.js';
import { isImageFile } from './file-service.js';
import { historyDir, withImageLock } from './image-edit.js';

const exclusiveCopy = constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE;
const pathKey = (file: string) => process.platform === 'win32' ? file.toLowerCase() : file;
const errorCode = (error: unknown) => (error as NodeJS.ErrnoException)?.code;

async function statIfPresent(file: string) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  }
}

async function hasHistory(file: string) {
  const dir = historyDir(file);
  const parent = await statIfPresent(path.dirname(dir));
  if (!parent) return false;
  if (!parent.isDirectory()) throw new Error('Invalid image history folder: ' + path.dirname(dir));
  const history = await statIfPresent(dir);
  if (!history) return false;
  if (!history.isDirectory()) throw new Error('Invalid image history: ' + dir);
  return true;
}

async function transferOne(file: string, target: string, copy: boolean, result: TransferResult, original: string) {
  const before = await fs.lstat(file);
  if (!before.isFile()) throw new Error('Expected a regular image file: ' + file);
  if (await statIfPresent(target) || await hasHistory(target)) {
    result.conflicts.push(original);
    return;
  }
  const fromHistory = historyDir(file);
  const toHistory = historyDir(target);
  const historyFiles: string[] = [];
  let createdHistory = false;
  let createdImage = false;
  try {
    if (await hasHistory(file)) {
      await fs.mkdir(path.dirname(toHistory), { recursive: true });
      await fs.mkdir(toHistory);
      createdHistory = true;
      for (const entry of await fs.readdir(fromHistory, { withFileTypes: true })) {
        if (!entry.isFile()) throw new Error('Invalid image history entry: ' + entry.name);
        await fs.copyFile(path.join(fromHistory, entry.name), path.join(toHistory, entry.name), exclusiveCopy);
        historyFiles.push(entry.name);
      }
    }
    if (!copy) {
      // A same-volume hard link preserves the file and its timestamps without copying its bytes.
      try {
        await fs.link(file, target);
        createdImage = true;
      } catch (error) {
        if (errorCode(error) === 'EEXIST') throw error;
        // Cross-volume moves and volumes without hard links use exclusive copy below.
      }
    }
    if (!createdImage) {
      await fs.copyFile(file, target, exclusiveCopy);
      createdImage = true;
      await fs.utimes(target, before.atime, before.mtime);
    }
    if (!copy) {
      // Only remove the source once the image and its recovery history are present at the destination.
      const current = await fs.lstat(file);
      if (before.ino !== current.ino || before.size !== current.size || before.mtimeMs !== current.mtimeMs) {
        throw new Error('Source changed during transfer: ' + file);
      }
      await fs.unlink(file);
    }
  } catch (error) {
    if (createdImage) await fs.unlink(target);
    if (createdHistory) {
      for (const name of historyFiles) await fs.unlink(path.join(toHistory, name));
      await fs.rmdir(toHistory);
    }
    if (errorCode(error) !== 'EEXIST') throw error;
    result.conflicts.push(original);
    return;
  }

  result.completed.push(original);
  if (!copy && createdHistory) {
    for (const name of historyFiles) await fs.unlink(path.join(fromHistory, name));
    await fs.rmdir(fromHistory);
  }
}

export async function transferImages(files: string[], destination: string, copy: boolean, roots: string[]) {
  if (!Array.isArray(files) || !files.length || typeof copy !== 'boolean' ||
      files.some(file => typeof file !== 'string' || !path.isAbsolute(file) || !isImageFile(file))) {
    throw new Error('Invalid image selection');
  }
  const sourceDir = path.dirname(path.resolve(files[0]));
  const isOpen = (dir: string) => roots.some(root => path.relative(root, dir) === '');
  if (!isOpen(sourceDir) || typeof destination !== 'string' || !path.isAbsolute(destination) ||
      !isOpen(destination) || files.some(file => path.relative(sourceDir, path.dirname(path.resolve(file))) !== '')) {
    throw new Error('Choose images and a destination from the open folders');
  }
  const [source, dest] = await Promise.all([fs.realpath(sourceDir), fs.realpath(destination)]);
  if (path.relative(source, dest) === '') throw new Error('Choose a different destination folder');
  const result: TransferResult = { completed: [], conflicts: [], errors: [] };
  const seen = new Set<string>();
  for (const original of files) {
    const name = path.basename(original);
    if (seen.has(pathKey(name))) continue;
    seen.add(pathKey(name));
    const file = path.join(source, name);
    const target = path.join(dest, name);
    // Consistent ordering also permits simultaneous transfers in opposite directions.
    const [first, second] = pathKey(file) < pathKey(target) ? [file, target] : [target, file];
    try {
      await withImageLock(first, () => withImageLock(second, () => transferOne(file, target, copy, result, original)));
    } catch (error) {
      result.errors.push({ file: original, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}
