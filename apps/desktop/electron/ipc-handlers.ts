import { pathAfterFolderRename } from '../shared/folder-path.js';
import { writeCollage } from './services/collage.js';
import { renameImages } from './services/batch-rename.js';
import { transferImages } from './services/image-transfer.js';
import { BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import fs from 'fs';
import { hasEditHistory, historyDir, readEditableImage, saveEditedImage, restoreEditedImage, withImageLock } from './services/image-edit.js';
import type { ImageRecipe, ImageSaveMode } from './types/image-edit.js';
import { revealFile } from './services/reveal-file.js';
import path from 'path';
import {
  readImageInfo,
  writeImageInfo,
  saveImageWithMetadata,
  endExifTool,
  getEmptyParameters,
} from './services/metadata-service.js';
import { isImageFile, listImageFiles, listDirectories, watchDirectory, isPathUnderBase } from './services/file-service.js';
import type { SDImageMetadata, PNGMetadata } from './types/metadata.js';
import { addOpenedRoot, removeOpenedRoot, getOpenedRoots, validatePathUnderRoot } from './shared-state.js';

const unwatchFns = new Map<string, () => Promise<void>>();

function getMainWindow(): BrowserWindow | null {
  const wins = BrowserWindow.getAllWindows();
  return wins.length ? (wins[0] as BrowserWindow) : null;
}

function startWatching(dir: string) {
  const win = getMainWindow();
  if (win && !unwatchFns.has(dir)) {
    unwatchFns.set(dir, watchDirectory(dir, (event, fullPath) => {
      win.webContents.send('fs:dir-changed', { event, fullPath });
    }));
  }
}

async function stopWatching(dir: string) {
  const stop = unwatchFns.get(dir);
  unwatchFns.delete(dir);
  await stop?.();
}

function validateUnderRoot(filePath: string): boolean {
  return validatePathUnderRoot(filePath);
}

function listedImagePath(file: string): string {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !isImageFile(file)) throw new Error('Invalid image path');
  const target = path.resolve(file);
  if (!getOpenedRoots().some(root => path.relative(root, path.dirname(target)) === '')) {
    throw new Error('Image is outside the current folder list');
  }
  return target;
}

async function revealListedImage(file: string): Promise<void> {
  const target = listedImagePath(file);
  if (!(await fs.promises.lstat(target)).isFile()) throw new Error('Image is no longer available');
  await revealFile(target);
}

function chooseMenuItem(win: BrowserWindow, x: number, y: number, labels: string[]) {
  return new Promise<number | null>(resolve => {
    const menu = Menu.buildFromTemplate(labels.map((label, index) => ({ label, click: () => resolve(index) })));
    menu.popup({ window: win, x, y, callback: () => setImmediate(() => resolve(null)) });
  });
}

export function registerIpcHandlers(): void {
  const outputDirectories = new WeakMap<Electron.WebContents, string>();
  ipcMain.handle('fs:transferImages', (_, files: string[], destination: string, copy: boolean) =>
    transferImages(files, destination, copy, getOpenedRoots()));
  ipcMain.handle('image:save-collage', async (event, dir: string, output: string, png: Uint8Array) => {
    if (typeof dir !== 'string' || !path.isAbsolute(dir) ||
        !getOpenedRoots().some(root => path.relative(root, dir) === '')) {
      throw new Error('Folder is no longer open');
    }
    if (typeof output !== 'string' || !path.isAbsolute(output)) throw new Error('Invalid output directory');
    const savedHere = path.relative(dir, output) === '';
    const chosen = outputDirectories.get(event.sender);
    if (!savedHere && (!chosen || path.relative(chosen, output) !== '')) throw new Error('Choose an output directory');
    return { path: await writeCollage(path.resolve(output), png), savedHere };
  });
  ipcMain.handle('fs:renameImages', (_, files: string[], prefix: string) =>
    renameImages(files, prefix, getOpenedRoots()));

  async function editablePath(file: string) {
    if (typeof file !== 'string') throw new Error('Invalid image path');
    const resolved = await fs.promises.realpath(file);
    const parents = await Promise.all(getOpenedRoots().map(root => fs.promises.realpath(root).catch(() => '')));
    if (!parents.some(root => root && path.relative(root, path.dirname(resolved)) === '') ||
        !/\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(resolved)) throw new Error('Image is outside the open folders');
    return resolved;
  }
  ipcMain.handle('image:edit-read', async (_, file: string) => readEditableImage(await editablePath(file)));
  ipcMain.handle('image:edit-save', async (_, file: string, revision: string, recipe: ImageRecipe, data: Uint8Array, mode?: ImageSaveMode) =>
    saveEditedImage(await editablePath(file), revision, recipe, data, mode));
  ipcMain.handle('image:edit-restore', async (_, file: string, revision: string) =>
    restoreEditedImage(await editablePath(file), revision));

  ipcMain.handle('app:ping', (): 'pong' => 'pong');

  ipcMain.handle('dialog:openDirectory', async (): Promise<string | null> => {
    const win = getMainWindow() ?? undefined;
    const result = await dialog.showOpenDialog(win as InstanceType<typeof BrowserWindow>, {
      properties: ['openDirectory'],
      title: '选择图片所在文件夹',
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const dir = path.resolve(result.filePaths[0]!);
    addOpenedRoot(dir);

    startWatching(dir);
    return dir;
  });

  /** 仅选择输出目录，不加入已打开目录也不监听变更 */
  ipcMain.handle('dialog:chooseOutputDirectory', async (event): Promise<string | null> => {
    const win = getMainWindow() ?? undefined;
    const result = await dialog.showOpenDialog(win as InstanceType<typeof BrowserWindow>, {
      properties: ['openDirectory', 'createDirectory'],
      title: '选择导出目录',
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const output = path.resolve(result.filePaths[0]!);
    outputDirectories.set(event.sender, output);
    return output;
  });

  /** 拖入路径（文件或文件夹）：若是文件则取其所在目录，加入已打开列表并开启监听，返回解析后的目录路径或 null */
  ipcMain.handle('dialog:addDirectoryByPath', async (_, rawPath: string): Promise<string | null> => {
    if (!rawPath || typeof rawPath !== 'string') return null;
    const resolved = path.resolve(rawPath.trim());
    let dir: string;
    try {
      const stat = fs.statSync(resolved);
      if (stat.isDirectory()) {
        dir = resolved;
      } else if (stat.isFile()) {
        dir = path.dirname(resolved);
      } else {
        return null;
      }
    } catch {
      return null;
    }
    addOpenedRoot(dir);
    startWatching(dir);
    return dir;
  });

  ipcMain.handle('fs:showDirectoryMenu', async (event, dir: string, x: number, y: number, openLabel: string, renameLabel: string, removeLabel: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || typeof dir !== 'string') return null;
    const resolved = path.resolve(dir);
    const action = await chooseMenuItem(win, x, y, [openLabel, renameLabel, removeLabel]);
    if (action === 0) {
      if (!getOpenedRoots().some(root => path.relative(root, resolved) === '') || !(await fs.promises.stat(resolved)).isDirectory()) {
        throw new Error('Folder is no longer available');
      }
      const error = await shell.openPath(resolved);
      if (error) throw new Error(error);
    }
    return action === 1 ? 'rename' : action === 2 ? 'remove' : null;
  });

  ipcMain.handle('fs:revealImage', (_, file: string) => revealListedImage(file));
  ipcMain.handle('fs:showImageMenu', async (event, file: string, x: number, y: number, previewLabel: string, revealLabel: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || typeof file !== 'string') return null;
    const target = listedImagePath(file);
    const action = await chooseMenuItem(win, x, y, [previewLabel, revealLabel]);
    if (action === 1) await revealListedImage(target);
    return action === 0 ? 'preview' : null;
  });

  ipcMain.handle('fs:removeDirectory', async (_, dirPath: string): Promise<void> => {
    await stopWatching(path.resolve(dirPath));
    removeOpenedRoot(dirPath);
  });

  /** 重命名目录（同级改名）：仅允许已打开的根目录本身改名 */
  ipcMain.handle(
    'fs:renameDir',
    async (
      _,
      dirPath: string,
      newName: string
    ): Promise<{ ok: boolean; newPath?: string; error?: string }> => {
      try {
        if (!dirPath || typeof dirPath !== 'string') return { ok: false, error: '无效路径' };
        if (!newName || typeof newName !== 'string') return { ok: false, error: '无效名称' };
        const resolvedOld = path.resolve(dirPath);
        const roots = getOpenedRoots().map((p) => path.resolve(p));
        const isRoot = roots.some((r) => path.resolve(r) === resolvedOld);
        if (!isRoot) return { ok: false, error: '仅允许重命名已打开的目录' };
        const trimmed = newName.trim();
        if (!trimmed) return { ok: false, error: '名称不能为空' };
        if (trimmed.includes(path.sep) || trimmed.includes('/') || trimmed.includes('\\')) {
          return { ok: false, error: '名称不能包含路径分隔符' };
        }
        const parent = path.dirname(resolvedOld);
        if (parent === resolvedOld || trimmed === '.' || trimmed === '..') return { ok: false, error: '无效目录名称' };
        if (process.platform === 'win32' && (/[<>:"|?*\x00-\x1f]|\.$/.test(trimmed) ||
          /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(trimmed))) {
          return { ok: false, error: '无效目录名称' };
        }
        const resolvedNew = path.join(parent, trimmed);
        if (resolvedNew === resolvedOld) return { ok: true, newPath: resolvedOld };
        const siblings = await fs.promises.readdir(parent);
        if (siblings.includes(trimmed) || (path.relative(resolvedOld, resolvedNew) !== '' && fs.existsSync(resolvedNew))) {
          return { ok: false, error: '目标已存在' };
        }
        const affected = roots.map(oldPath => ({
          oldPath, newPath: pathAfterFolderRename(oldPath, resolvedOld, resolvedNew),
        })).filter(pair => pair.oldPath !== pair.newPath);
        await Promise.all(affected.map(({ oldPath }) => stopWatching(oldPath)));
        try {
          await fs.promises.rename(resolvedOld, resolvedNew);
        } catch (error) {
          affected.forEach(({ oldPath }) => startWatching(oldPath));
          throw error;
        }
        for (const { oldPath, newPath } of affected) {
          removeOpenedRoot(oldPath);
          addOpenedRoot(newPath);
          startWatching(newPath);
        }
        return { ok: true, newPath: resolvedNew };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
  );

  ipcMain.handle(
    'fs:listImages',
    async (_, dirPath: string): Promise<{ entries: string[]; total: number }> => {
      const resolved = path.resolve(dirPath);
      const roots = getOpenedRoots();
      const underAny = roots.some((root) => isPathUnderBase(resolved, root));
      if (!underAny) {
        return { entries: [], total: 0 };
      }
      return listImageFiles(resolved);
    }
  );

  ipcMain.handle('fs:listDirs', async (_, dirPath: string): Promise<string[]> => {
    const resolved = path.resolve(dirPath);
    const roots = getOpenedRoots();
    const underAny = roots.some((root) => isPathUnderBase(resolved, root));
    if (!underAny) return [];
    try {
      return await listDirectories(resolved);
    } catch {
      return [];
    }
  });

  ipcMain.handle('image:has-edit-history', (_, file: string) => hasEditHistory(listedImagePath(file)));

  ipcMain.handle('fs:deleteFile', async (_, filePath: string, includeHistory = false) => {
    let historyTrashed = false;
    try {
      const resolved = listedImagePath(filePath);
      await withImageLock(resolved, async () => {
        if (!(await fs.promises.lstat(resolved)).isFile()) throw new Error('Expected an image file');
        if (includeHistory === true && await hasEditHistory(resolved)) {
          await shell.trashItem(historyDir(resolved));
          historyTrashed = true;
        }
        await shell.trashItem(resolved);
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, historyTrashed, error: e instanceof Error ? e.message : String(e) };
    }
  });

  /** 由主进程用 path.join 构建“默认保存路径”，保证平台路径正确 */
  ipcMain.handle('path:buildSavePath', (_, originalPath: string, nameNoExt: string): string => {
    const resolved = path.resolve(originalPath);
    if (!validateUnderRoot(resolved)) return '';
    const dir = path.dirname(resolved);
    const ext = path.extname(resolved) || '.png';
    const base = (nameNoExt || path.basename(resolved, ext)).replace(/\.[^.]+$/, '');
    return path.join(dir, base + ext);
  });

  /** 在主进程内直接弹出另存为对话框并返回用户选择路径；不传 parent 避免部分系统下对话框被遮挡 */
  ipcMain.handle(
    'dialog:saveFileWithSuggestedName',
    async (_, originalPath: string, nameNoExt: string): Promise<string | null> => {
      try {
        if (!originalPath || typeof originalPath !== 'string') return null;
        const resolved = path.resolve(originalPath);
        if (!validateUnderRoot(resolved)) return null;
        const dir = path.dirname(resolved);
        const ext = path.extname(resolved) || '.png';
        const base =
          (nameNoExt || path.basename(resolved, ext)).trim().replace(/\.[^.]+$/, '') ||
          path.basename(resolved, ext);
        const defaultPath = path.join(dir, base + ext);
        const win = getMainWindow();
        if (win && !win.isDestroyed()) {
          win.focus();
          win.moveTop?.();
        }
        const dialogWin = win && !win.isDestroyed() ? win : undefined;
        const result = await dialog.showSaveDialog(dialogWin as InstanceType<typeof BrowserWindow>, {
          defaultPath,
          title: '另存为',
          buttonLabel: '保存',
          filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'] }],
        });
        if (result.canceled || !result.filePath) return null;
        return result.filePath;
      } catch (e) {
        console.error('[saveFileWithSuggestedName]', e);
        return null;
      }
    }
  );

  ipcMain.handle('dialog:saveFile', async (_, defaultPath: string): Promise<string | null> => {
    if (!defaultPath || typeof defaultPath !== 'string') return null;
    const normalized = path.normalize(path.resolve(defaultPath));
    const win = getMainWindow() ?? undefined;
    try {
      const result = await dialog.showSaveDialog(win as InstanceType<typeof BrowserWindow>, {
        defaultPath: normalized,
        title: '另存为',
        filters: [
          { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      if (result.canceled || !result.filePath) return null;
      return result.filePath;
    } catch (e) {
      console.error('showSaveDialog error', e);
      return null;
    }
  });

  ipcMain.handle('metadata:read', async (_, filePath: string): Promise<PNGMetadata> => {
    if (!validateUnderRoot(filePath)) return { tags: {}, parameters: getEmptyParameters() };
    return readImageInfo(path.resolve(filePath));
  });

  /** 另存为：复制到新路径并写入元数据，不覆盖原图 */
  ipcMain.handle(
    'metadata:saveAs',
    async (
      _,
      originalPath: string,
      targetPath: string,
      meta: SDImageMetadata
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!validateUnderRoot(originalPath)) {
        return { ok: false, error: '路径不在当前工作目录内' };
      }
      const targetResolved = path.resolve(targetPath);
      try {
        await saveImageWithMetadata(path.resolve(originalPath), meta, targetResolved);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
  );

  /** 原地覆盖写入（仅在用户明确选择时由前端调用）；成功时写后重读并返回最新 meta 供前端刷新 */
  ipcMain.handle(
    'metadata:write',
    async (
      _,
      filePath: string,
      meta: SDImageMetadata
    ): Promise<{ ok: boolean; error?: string; meta?: PNGMetadata | null }> => {
      if (!validateUnderRoot(filePath)) {
        return { ok: false, error: '路径不在当前工作目录内' };
      }
      try {
        const resolved = path.resolve(filePath);
        await writeImageInfo(resolved, meta);
        const readBack = await readImageInfo(resolved);
        return { ok: true, meta: readBack };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
  );
}

/** 设置应用菜单：File 下增加语言子菜单（中文 / English / 日本語） */
export function setupAppMenu(): void {
  const sendLocale = (locale: string) => {
    getMainWindow()?.webContents.send('app:locale', locale);
  };
  const template: Parameters<typeof Menu.buildFromTemplate>[0] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Language',
          submenu: [
            { label: '中文', click: () => sendLocale('zh') },
            { label: 'English', click: () => sendLocale('en') },
            { label: '日本語', click: () => sendLocale('ja') },
          ],
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    { role: 'help' },
  ];
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

export async function onAppQuit(): Promise<void> {
  await Promise.all([...unwatchFns.keys()].map(stopWatching));
  await endExifTool();
}
