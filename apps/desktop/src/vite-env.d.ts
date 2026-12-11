/// <reference types="vite/client" />

import type { SDImageMetadata, PNGMetadata } from './types/metadata';

/** 与 electron/preload.ts 暴露的 API 保持一致 */
declare global {
  interface Window {
    electronAPI: {
      revealImage: import('../electron/ipc-types').IpcInvokeMap['fs:revealImage'];
      transferImages: import('../electron/ipc-types').IpcInvokeMap['fs:transferImages'];
      saveCollage(dir: string, output: string, png: Uint8Array): Promise<{ path: string; savedHere: boolean }>;
      renameImages(files: string[], prefix: string): Promise<{ originalPath: string; newPath: string }[]>;
      readEditableImage(file: string): Promise<import('../electron/types/image-edit').EditableImage>;
      saveEditedImage(file: string, revision: string, recipe: import('../electron/types/image-edit').ImageRecipe, bytes: Uint8Array, mode?: import('../electron/types/image-edit').ImageSaveMode): Promise<string>;
      restoreEditedImage(file: string, revision: string): Promise<string>;
      ping(): Promise<'pong'>;
      openDirectory(): Promise<string | null>;
      chooseOutputDirectory(): Promise<string | null>;
      /** 从拖放得到的 File 获取本地路径（preload 中 webUtils.getPathForFile） */
      getPathForDroppedFile(file: File): string;
      addDirectoryByPath(dirPath: string): Promise<string | null>;
      listImages(dirPath: string): Promise<{ entries: string[]; total: number }>;
      listDirs(dirPath: string): Promise<string[]>;
      showImageMenu(file: string, x: number, y: number, previewLabel: string, revealLabel: string): Promise<'preview' | null>;
      showDirectoryMenu(dir: string, x: number, y: number, openLabel: string, renameLabel: string, removeLabel: string): Promise<'rename' | 'remove' | null>;
      removeDirectory(dirPath: string): Promise<void>;
      renameDirectory(
        dirPath: string,
        newName: string
      ): Promise<{ ok: boolean; newPath?: string; error?: string }>;
      hasEditHistory(filePath: string): Promise<boolean>;
      deleteFile(filePath: string, includeHistory?: boolean): Promise<{ ok: boolean; historyTrashed?: boolean; error?: string }>;
      buildSavePath(originalPath: string, nameNoExt: string): Promise<string>;
      showSaveDialogWithSuggestedName(originalPath: string, nameNoExt: string): Promise<string | null>;
      showSaveDialog(defaultPath: string): Promise<string | null>;
      readImageMetadata(filePath: string): Promise<PNGMetadata>;
      saveImageWithMetadata(
        originalPath: string,
        targetPath: string,
        meta: SDImageMetadata
      ): Promise<{ ok: boolean; error?: string }>;
      writeImageMetadata(
        filePath: string,
        meta: SDImageMetadata
      ): Promise<{ ok: boolean; error?: string; meta?: PNGMetadata | null }>;
      onDirChanged(
        callback: (payload: { event: 'add' | 'unlink' | 'change'; fullPath: string }) => void
      ): () => void;
      /** 订阅语言切换（File > Language 菜单） */
      onLocaleChange(callback: (locale: string) => void): () => void;
    };
  }
}

export {};
