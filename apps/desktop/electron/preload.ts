import { contextBridge, ipcRenderer, webUtils } from 'electron';

/** 主进程推送的目录变更事件 */
export type DirChangedPayload = { event: 'add' | 'unlink' | 'change'; fullPath: string };

/**
 * 仅在此处向渲染进程暴露允许调用的 IPC 方法，禁止暴露整个 ipcRenderer。
 * 渲染进程通过 preload 桥接调用这些 API。
 */
const electronAPI = {
  transferImages: (files: string[], destination: string, copy: boolean): Promise<import('../shared/image-transfer.js').TransferResult> =>
    ipcRenderer.invoke('fs:transferImages', files, destination, copy),
  saveCollage: (dir: string, output: string, png: Uint8Array): Promise<{ path: string; savedHere: boolean }> =>
    ipcRenderer.invoke('image:save-collage', dir, output, png),
  renameImages: (files: string[], prefix: string): Promise<{ originalPath: string; newPath: string }[]> =>
    ipcRenderer.invoke('fs:renameImages', files, prefix),
  readEditableImage: (file: string): Promise<import('./types/image-edit.js').EditableImage> =>
    ipcRenderer.invoke('image:edit-read', file),
  saveEditedImage: (file: string, revision: string, recipe: import('./types/image-edit.js').ImageRecipe, bytes: Uint8Array, mode?: import('./types/image-edit.js').ImageSaveMode): Promise<string> =>
    ipcRenderer.invoke('image:edit-save', file, revision, recipe, bytes, mode),
  restoreEditedImage: (file: string, revision: string): Promise<string> =>
    ipcRenderer.invoke('image:edit-restore', file, revision),
  ping(): Promise<'pong'> {
    return ipcRenderer.invoke('app:ping') as Promise<'pong'>;
  },
  /** 打开文件夹对话框，返回选择的目录路径；并开始 chokidar 监听 */
  openDirectory(): Promise<string | null> {
    return ipcRenderer.invoke('dialog:openDirectory') as Promise<string | null>;
  },
  /** 选择批量导出的目标目录（不加入工作目录） */
  chooseOutputDirectory(): Promise<string | null> {
    return ipcRenderer.invoke('dialog:chooseOutputDirectory') as Promise<string | null>;
  },
  /** 从拖放得到的 File 获取本地路径（仅在 preload 中可用，contextIsolation 下必须经此桥接） */
  getPathForDroppedFile(file: File): string {
    try {
      return webUtils.getPathForFile(file) ?? '';
    } catch {
      return '';
    }
  },
  /** 拖入路径（文件或文件夹）：校验后加入已打开列表并监听，返回解析后的目录路径或 null */
  addDirectoryByPath(dirPath: string): Promise<string | null> {
    return ipcRenderer.invoke('dialog:addDirectoryByPath', dirPath) as Promise<string | null>;
  },
  listImages(dirPath: string): Promise<{ entries: string[]; total: number }> {
    return ipcRenderer.invoke('fs:listImages', dirPath) as Promise<{
      entries: string[];
      total: number;
    }>;
  },
  /** 列出目录下一层子目录路径，用于左侧目录树 */
  listDirs(dirPath: string): Promise<string[]> {
    return ipcRenderer.invoke('fs:listDirs', dirPath) as Promise<string[]>;
  },
  showImageMenu(file: string, x: number, y: number, previewLabel: string, revealLabel: string): Promise<'preview' | null> {
    return ipcRenderer.invoke('fs:showImageMenu', file, x, y, previewLabel, revealLabel);
  },
  revealImage(file: string): Promise<void> {
    return ipcRenderer.invoke('fs:revealImage', file);
  },
  showDirectoryMenu(dir: string, x: number, y: number, openLabel: string, renameLabel: string, removeLabel: string): Promise<'rename' | 'remove' | null> {
    return ipcRenderer.invoke('fs:showDirectoryMenu', dir, x, y, openLabel, renameLabel, removeLabel);
  },
  /** 从列表中移除目录并停止监听 */
  removeDirectory(dirPath: string): Promise<void> {
    return ipcRenderer.invoke('fs:removeDirectory', dirPath) as Promise<void>;
  },
  /** 重命名目录（同级改名），返回新路径 */
  renameDirectory(
    dirPath: string,
    newName: string
  ): Promise<{ ok: boolean; newPath?: string; error?: string }> {
    return ipcRenderer.invoke('fs:renameDir', dirPath, newName) as Promise<{
      ok: boolean;
      newPath?: string;
      error?: string;
    }>;
  },
  /** 删除文件（仅限当前工作目录内） */
  hasEditHistory(filePath: string): Promise<boolean> {
    return ipcRenderer.invoke('image:has-edit-history', filePath);
  },
  deleteFile(filePath: string, includeHistory = false): Promise<{ ok: boolean; historyTrashed?: boolean; error?: string }> {
    return ipcRenderer.invoke('fs:deleteFile', filePath, includeHistory);
  },
  /** 由主进程构建默认保存路径（与 originalPath 同目录、同后缀），保证路径格式正确 */
  buildSavePath(originalPath: string, nameNoExt: string): Promise<string> {
    return ipcRenderer.invoke('path:buildSavePath', originalPath, nameNoExt) as Promise<string>;
  },
  /** 在主进程内直接弹出另存为对话框（带建议文件名），返回用户选择路径；取消或出错返回 null */
  showSaveDialogWithSuggestedName(originalPath: string, nameNoExt: string): Promise<string | null> {
    return ipcRenderer.invoke('dialog:saveFileWithSuggestedName', originalPath, nameNoExt) as Promise<
      string | null
    >;
  },
  /** 另存为对话框，返回用户选择的目标路径 */
  showSaveDialog(defaultPath: string): Promise<string | null> {
    return ipcRenderer.invoke('dialog:saveFile', defaultPath) as Promise<string | null>;
  },
  /** 读取图片 SD 元数据（优先 PNG parameters，其次 EXIF UserComment） */
  readImageMetadata(filePath: string): Promise<import('./types/metadata.js').PNGMetadata | null> {
    return ipcRenderer.invoke('metadata:read', filePath) as Promise<
      import('./types/metadata.js').PNGMetadata | null
    >;
  },
  /** 另存为：复制到新路径并写入元数据，不覆盖原图 */
  saveImageWithMetadata(
    originalPath: string,
    targetPath: string,
    meta: import('./types/metadata.js').SDImageMetadata
  ): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke('metadata:saveAs', originalPath, targetPath, meta) as Promise<{
      ok: boolean;
      error?: string;
    }>;
  },
  /** 原地覆盖写入元数据（仅当用户明确选择覆盖时调用） */
  writeImageMetadata(
    filePath: string,
    meta: import('./types/metadata.js').SDImageMetadata
  ): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke('metadata:write', filePath, meta) as Promise<{
      ok: boolean;
      error?: string;
      meta?: import('./types/metadata.js').PNGMetadata | null;
    }>;
  },
  /** 订阅当前打开目录的文件变更（chokidar 推送，非轮询） */
  onDirChanged(callback: (payload: DirChangedPayload) => void): () => void {
    const handler = (_: unknown, payload: DirChangedPayload) => callback(payload);
    ipcRenderer.on('fs:dir-changed', handler);
    return () => {
      ipcRenderer.removeListener('fs:dir-changed', handler);
    };
  },
  /** 订阅语言切换（File > Language 菜单触发） */
  onLocaleChange(callback: (locale: string) => void): () => void {
    const handler = (_: unknown, locale: string) => callback(locale);
    ipcRenderer.on('app:locale', handler);
    return () => {
      ipcRenderer.removeListener('app:locale', handler);
    };
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);

export type PreloadAPI = typeof electronAPI;
