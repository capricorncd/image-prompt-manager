import * as fs from 'node:fs/promises';
import path from 'node:path';
import { numberedImageStem } from '../../shared/image-name.js';
import { isImageFile } from './file-service.js';
import { historyDir } from './image-edit.js';

interface Move {
  source: string;
  target: string;
  directory: boolean;
}

const busyFolders = new Set<string>();
const key = (file: string) => process.platform === 'win32' ? file.toLowerCase() : file;

async function statIfPresent(file: string) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function retryBusy<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!['EBUSY', 'EACCES', 'EPERM'].includes(code ?? '') || attempt >= 5) throw error;
      await new Promise(resolve => setTimeout(resolve, 50 * 2 ** attempt));
    }
  }
}

async function moveWithoutReplacing(source: string, target: string, directory: boolean) {
  if (directory) {
    if (await statIfPresent(target)) throw new Error('Already exists: ' + target);
    await retryBusy(() => fs.rename(source, target));
    return;
  }
  // Reserve the name exclusively. rename preserves file contents and timestamps.
  const placeholder = await retryBusy(() => fs.open(target, 'wx'));
  await placeholder.close();
  try {
    await retryBusy(() => fs.rename(source, target));
  } catch (error) {
    await retryBusy(() => fs.unlink(target));
    throw error;
  }
}

async function applyMoves(dir: string, moves: Move[]) {
  const sources = new Set(moves.map(move => key(move.source)));
  for (const { target } of moves) {
    if (!sources.has(key(target)) && await statIfPresent(target)) {
      throw new Error('Already exists: ' + target);
    }
  }

  const overlap = moves.some(move => sources.has(key(move.target)));
  const stage = await fs.mkdtemp(path.join(dir, '.ipm-'));
  const completed: Move[] = [];
  const steps = moves.map((move, index) => ({ ...move, temporary: path.join(stage, String(index)) }));
  const manifest = path.join(stage, 'rename.json');
  let keepStage = false;
  try {
    await fs.writeFile(manifest, JSON.stringify(steps.map(({ source, target, temporary }) => ({
      from: path.relative(dir, source),
      to: path.relative(dir, target),
      temporary: path.basename(temporary),
    }))), { flag: 'wx' });
    if (overlap) {
      for (const { source, temporary, directory } of steps) {
        await retryBusy(() => fs.rename(source, temporary));
        completed.push({ source, target: temporary, directory });
      }
    }
    for (const move of steps) {
      const source = overlap ? move.temporary : move.source;
      await moveWithoutReplacing(source, move.target, move.directory);
      completed.push({ source, target: move.target, directory: move.directory });
    }
  } catch (error) {
    const failures: unknown[] = [];
    for (const move of completed.reverse()) {
      try {
        await moveWithoutReplacing(move.target, move.source, move.directory);
      } catch (rollbackError) {
        failures.push(rollbackError);
      }
    }
    if (failures.length) {
      keepStage = true;
      throw new Error([
        'Batch rename failed: ' + String(error),
        'Restore failed: ' + String(failures[0]),
        'Recovery manifest: ' + manifest,
      ].join('\n'), { cause: error });
    }
    throw error;
  } finally {
    if (!keepStage) {
      await fs.rm(manifest, { force: true });
      await fs.rmdir(stage);
    }
  }
}

export async function renameImages(files: string[], prefix: string, openedRoots: string[]) {
  if (!Array.isArray(files) || !files.length || files.some(f => typeof f !== 'string' || !path.isAbsolute(f))) {
    throw new Error('Invalid image selection');
  }
  if (typeof prefix !== 'string' || !prefix.trim() || /[<>:"/\\|?*\x00-\x1f]/.test(prefix)) {
    throw new Error('Invalid filename prefix');
  }
  const dir = path.dirname(path.resolve(files[0]));
  if (!openedRoots.some(root => path.relative(root, dir) === '')) throw new Error('Folder is not open');
  const dirKey = key(dir);
  if (busyFolders.has(dirKey)) throw new Error('A rename is already in progress');
  busyFolders.add(dirKey);
  try {
    const filesSeen = new Set<string>();
    const moves: Move[] = [];
    const changed: { originalPath: string; newPath: string }[] = [];
    const historyRoot = await statIfPresent(path.dirname(historyDir(files[0])));
    if (historyRoot && !historyRoot.isDirectory()) throw new Error('Invalid image history directory');

    for (const [index, file] of files.entries()) {
      const source = path.resolve(file);
      if (path.relative(dir, path.dirname(source)) !== '' || !isImageFile(source) || filesSeen.has(key(source))) {
        throw new Error('Invalid or repeated image path');
      }
      filesSeen.add(key(source));
      if (!(await fs.lstat(source)).isFile()) throw new Error('Expected an image file: ' + source);
      const name = numberedImageStem(prefix.trim(), index) + path.extname(source);
      if (process.platform === 'win32' && /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name)) {
        throw new Error('Invalid filename: ' + name);
      }
      const target = path.join(dir, name);
      if (source === target) continue;
      changed.push({ originalPath: source, newPath: target });
      moves.push({ source, target, directory: false });
    }
    if (!changed.length) return changed;
    if (historyRoot) {
      const activeHistory = new Set<string>();
      for (const { originalPath, newPath } of changed) {
        const source = historyDir(originalPath);
        const target = historyDir(newPath);
        if (source === target) continue;
        const history = await statIfPresent(source);
        if (history) {
          if (!history.isDirectory()) throw new Error('Invalid image history: ' + source);
          moves.push({ source, target, directory: true });
          activeHistory.add(source);
        }
      }
      for (const { originalPath, newPath } of changed) {
        const target = historyDir(newPath);
        if (target !== historyDir(originalPath) && !activeHistory.has(target) && await statIfPresent(target)) {
          throw new Error('Edit history already exists for ' + path.basename(newPath));
        }
      }
    }
    await applyMoves(dir, moves);
    return changed;
  } finally {
    busyFolders.delete(dirKey);
  }
}
