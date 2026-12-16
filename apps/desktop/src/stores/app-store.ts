import { pathAfterFolderRename } from '../../shared/folder-path';
import { create } from 'zustand';
import type { SDImageMetadata } from '../types/metadata';
import type { Locale } from '../i18n';
import { setLocale as setI18nLocale } from '../i18n';
import { renameRatedFolder, updateRatingPaths } from './image-ratings';

const LOCALE_KEY = 'image-prompt-manager:locale';
function getInitialLocale(): Locale {
  try {
    const s = localStorage.getItem(LOCALE_KEY);
    if (s === 'zh' || s === 'en' || s === 'ja') return s;
  } catch {
    // ignore
  }
  return 'zh';
}
const initialLocale = getInitialLocale();
setI18nLocale(initialLocale);

/** 无原始信息时的默认元数据，便于用户仍可改文件名并另存为/覆盖保存 */
const EMPTY_METADATA: SDImageMetadata = {
  prompt: '',
  negativePrompt: '',
  steps: null,
  sampler: null,
  cfgScale: null,
  seed: null,
  size: null,
  modelHash: null,
  model: null,
  raw: '',
  userComment: '',
};

interface AppState {
  imageRevisions: Record<string, string>;
  setImageRevision: (file: string, revision: string) => void;
  directoryList: string[];
  currentDir: string | null;
  imagePaths: string[];
  hasMore: boolean;
  /** 当前文件夹内图片总数（首次分页时由 listImages 返回） */
  totalImageCount: number | null;
  loading: boolean;
  selectedPath: string | null;
  batchMode: boolean;
  batchSelectedPaths: string[];
  batchSelectionAnchor: string | null;
  rawMetadata: Record<string, unknown>;
  metadata: SDImageMetadata | null;
  editedMetadata: SDImageMetadata | null;
  error: string | null;
  addDirectory: (dir: string) => void;
  removeDirectory: (dir: string) => void;
  /** 拖拽排序：用新的顺序覆盖目录列表（会持久化） */
  setDirectoryListOrder: (ordered: string[]) => void;
  /** 重命名目录后替换列表中的路径并保持 currentDir */
  replaceDirectoryPath: (originalPath: string, newPath: string) => void;
  setCurrentDir: (dir: string | null) => void;
  setImagePaths: (paths: string[], total: number) => void;
  clearImages: () => void;
  setLoading: (v: boolean) => void;
  selectImage: (path: string | null, meta: SDImageMetadata | null) => void;
  setBatchMode: (enabled: boolean) => void;
  selectThumbnail: (path: string, gesture: 'single' | 'toggle' | 'range', visiblePaths: string[]) => void;
  setBatchSelection: (paths: string[]) => void;
  setRawMetadata: (tags: Record<string, unknown>) => void;
  setEditedMetadata: (meta: SDImageMetadata | null) => void;
  setError: (msg: string | null) => void;
  resetOnDirChange: () => void;
  /** 另存为后替换列表中的路径并保持选中，用于保持滚动与选中状态 */
  replaceImagePaths: (changes: { originalPath: string; newPath: string }[]) => void;
  removeImagePaths: (paths: string[]) => void;
  /** 启动时恢复目录列表（仅用于从持久化恢复） */
  restoreDirectories: (dirs: string[], currentDir: string | null) => void;
  locale: Locale;
  setLocale: (locale: Locale) => void;
}

export const useAppStore = create<AppState>((set) => ({
  imageRevisions: {},
  setImageRevision: (file, revision) => set(state => ({ imageRevisions: { ...state.imageRevisions, [file]: revision } })),
  directoryList: [],
  currentDir: null,
  imagePaths: [],
  hasMore: false,
  totalImageCount: null,
  loading: false,
  selectedPath: null,
  batchMode: false,
  batchSelectedPaths: [],
  batchSelectionAnchor: null,
  rawMetadata: {},
  metadata: null,
  editedMetadata: null,
  error: null,
  locale: initialLocale,

  setLocale: (locale) => {
    try {
      localStorage.setItem(LOCALE_KEY, locale);
    } catch {
      // ignore
    }
    setI18nLocale(locale);
    set({ locale });
  },

  addDirectory: (dir) =>
    set((s) => {
      const normalized = dir.replace(/[/\\]+$/, '');
      if (s.directoryList.some((d) => d === normalized)) return s;
      return { directoryList: [...s.directoryList, normalized] };
    }),

  removeDirectory: (dir) =>
    set((s) => {
      const normalized = dir.replace(/[/\\]+$/, '');
      const next = s.directoryList.filter((d) => d !== normalized);
      const nextCurrent = s.currentDir === normalized ? (next[0] ?? null) : s.currentDir;
      return {
        directoryList: next,
        currentDir: nextCurrent,
        imagePaths: nextCurrent === s.currentDir ? s.imagePaths : [],
        hasMore: false,
        totalImageCount: nextCurrent === s.currentDir ? s.totalImageCount : null,
        selectedPath: null,
        batchSelectedPaths: [],
        batchSelectionAnchor: null,
        metadata: null,
        editedMetadata: null,
      };
    }),

  setDirectoryListOrder: (ordered) => set({ directoryList: ordered }),

  replaceDirectoryPath: (originalPath, newPath) =>
    set((s) => {
      const rename = (p: string) => pathAfterFolderRename(p, originalPath, newPath);
      renameRatedFolder(originalPath, newPath);
      return {
        directoryList: s.directoryList.map(rename),
        currentDir: s.currentDir && rename(s.currentDir),
        imagePaths: s.imagePaths.map(rename),
        selectedPath: s.selectedPath && rename(s.selectedPath),
        batchSelectedPaths: s.batchSelectedPaths.map(rename),
        batchSelectionAnchor: s.batchSelectionAnchor && rename(s.batchSelectionAnchor),
        imageRevisions: Object.fromEntries(Object.entries(s.imageRevisions).map(([p, revision]) => [rename(p), revision])),
      };
    }),

  setCurrentDir: (dir) =>
    set({
      currentDir: dir,
      imagePaths: [],
      hasMore: false,
      totalImageCount: null,
      selectedPath: null,
      batchSelectedPaths: [],
      batchSelectionAnchor: null,
      metadata: null,
      editedMetadata: null,
    }),

  setImagePaths: (paths, total) =>
    set({
      imagePaths: paths,
      totalImageCount: total,
    }),

  clearImages: () => set({ imagePaths: [], hasMore: false, totalImageCount: null }),

  setLoading: (v) => set({ loading: v }),

  selectImage: (path, meta) =>
    set({ selectedPath: path, metadata: meta, editedMetadata: meta ? { ...meta } : { ...EMPTY_METADATA } }),

  setBatchMode: (enabled) =>
    set((s) => ({
      batchMode: enabled,
      batchSelectedPaths: enabled ? s.batchSelectedPaths : [],
      batchSelectionAnchor: enabled && s.batchMode ? s.batchSelectionAnchor : null,
    })),

  selectThumbnail: (path, gesture, visiblePaths) =>
    set((s) => {
      const previous = s.batchSelectionAnchor;
      let selection = s.batchSelectedPaths;
      if (!s.batchMode) {
        if (gesture === 'single' || !previous || previous === path || !visiblePaths.includes(previous)) {
          return { batchSelectionAnchor: path };
        }
        selection = [previous];
      }

      const norm = (p: string) => p.replace(/\\/g, '/');
      const extendRange = gesture === 'range';
      let range = [path];
      let anchor = path;
      if (extendRange && previous) {
        const anchorKey = norm(previous);
        const targetKey = norm(path);
        const start = visiblePaths.findIndex((p) => norm(p) === anchorKey);
        const end = visiblePaths.findIndex((p) => norm(p) === targetKey);
        if (start >= 0 && end >= 0) {
          range = visiblePaths.slice(Math.min(start, end), Math.max(start, end) + 1);
          // 连续 Shift 点击保留同一起点，重复点击终点可切换整段。
          anchor = previous;
        }
      }

      const selected = new Map(selection.map((p) => [norm(p), p]));
      const remove = range.every((p) => selected.has(norm(p)));
      for (const p of range) {
        if (remove) selected.delete(norm(p));
        else selected.set(norm(p), p);
      }
      const paths = [...selected.values()];
      return {
        batchMode: true,
        batchSelectedPaths: paths,
        batchSelectionAnchor: remove && !extendRange ? paths.at(-1) ?? null : anchor,
        selectedPath: remove && s.selectedPath && !selected.has(norm(s.selectedPath)) ? null : s.selectedPath,
      };
    }),

  setBatchSelection: (paths) => set((s) => ({
    batchSelectedPaths: paths,
    batchSelectionAnchor: paths.length ? s.batchSelectionAnchor : null,
  })),

  setEditedMetadata: (meta) => set({ editedMetadata: meta }),

  setError: (msg) => set({ error: msg }),

  resetOnDirChange: () =>
    set({
      imagePaths: [],
      hasMore: false,
      totalImageCount: null,
      selectedPath: null,
      batchSelectedPaths: [],
      batchSelectionAnchor: null,
      metadata: null,
      editedMetadata: null,
    }),

  replaceImagePaths: (changes) =>
    set((s) => {
      updateRatingPaths(changes);
      const norm = (p: string) => p.replace(/\\/g, '/');
      const names = new Map(changes.map(({ originalPath, newPath }) => [norm(originalPath), newPath]));
      const renamed = (p: string) => names.get(norm(p)) ?? p;
      const imageRevisions = { ...s.imageRevisions };
      for (const { originalPath } of changes) delete imageRevisions[originalPath];
      for (const { originalPath, newPath } of changes) {
        if (s.imageRevisions[originalPath]) imageRevisions[newPath] = s.imageRevisions[originalPath];
      }
      return {
        imagePaths: s.imagePaths.map(renamed),
        selectedPath: s.selectedPath ? renamed(s.selectedPath) : null,
        batchSelectedPaths: s.batchSelectedPaths.map(renamed),
        batchSelectionAnchor: s.batchSelectionAnchor ? renamed(s.batchSelectionAnchor) : null,
        imageRevisions,
      };
    }),

  removeImagePaths: (paths) =>
    set((s) => {
      const norm = (p: string) => p.replace(/\\/g, '/');
      const removed = new Set(paths.map(norm));
      const keep = (p: string) => !removed.has(norm(p));
      const nextPaths = s.imagePaths.filter(keep);
      const wasSelected = s.selectedPath !== null && !keep(s.selectedPath);
      const nextBatchSelectedPaths = s.batchSelectedPaths.filter(keep);
      return {
        imagePaths: nextPaths,
        selectedPath: wasSelected ? null : s.selectedPath,
        batchSelectedPaths: nextBatchSelectedPaths,
        batchSelectionAnchor:
          s.batchSelectionAnchor && !keep(s.batchSelectionAnchor)
            ? nextBatchSelectedPaths.at(-1) ?? null
            : s.batchSelectionAnchor,
        metadata: wasSelected ? null : s.metadata,
        rawMetadata: wasSelected ? {} : s.rawMetadata,
        editedMetadata: wasSelected ? null : s.editedMetadata,
        imageRevisions: Object.fromEntries(Object.entries(s.imageRevisions).filter(([file]) => keep(file))),
        totalImageCount: s.totalImageCount != null ? s.totalImageCount - (s.imagePaths.length - nextPaths.length) : null,
      };
    }),

  setRawMetadata: (tags) => set({ rawMetadata: tags }),

  restoreDirectories: (dirs, currentDir) => set({ directoryList: dirs, currentDir }),
}));

const PERSIST_KEY = 'image-prompt-manager:directories';

type SavedDirectories = Pick<AppState, 'directoryList' | 'currentDir'> & { selectedPath?: string | null };

function persistDirectories(data: SavedDirectories) {
  try {
    localStorage.setItem(PERSIST_KEY, JSON.stringify(data));
  } catch {
    // Storage may be unavailable.
  }
}

export function persistLastView(previewPath: string | null, pendingPath?: string) {
  const state = useAppStore.getState();
  const { directoryList, currentDir, batchSelectionAnchor, selectedPath, batchMode, batchSelectedPaths } = state;
  if (!currentDir) return;

  // Shift selects a range but keeps its first thumbnail as the anchor.
  const active = batchMode
    ? [pendingPath, selectedPath, batchSelectionAnchor].find(p => p && batchSelectedPaths.includes(p))
    : pendingPath ?? batchSelectionAnchor ?? selectedPath;
  const file = previewPath ?? active;
  persistDirectories({
    directoryList,
    currentDir,
    selectedPath: file && (state.totalImageCount === null || state.imagePaths.includes(file)) ? file : null,
  });
}

export function getPersistedDirectories(): SavedDirectories | null {
  try {
    const raw = localStorage.getItem(PERSIST_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<SavedDirectories>;
    if (!Array.isArray(data.directoryList)) return null;
    return {
      directoryList: data.directoryList,
      currentDir: typeof data.currentDir === 'string' ? data.currentDir : null,
      selectedPath: typeof data.selectedPath === 'string' ? data.selectedPath : null,
    };
  } catch {
    return null;
  }
}

useAppStore.subscribe(({ directoryList, currentDir }, previous) => {
  if (directoryList !== previous.directoryList || currentDir !== previous.currentDir) {
    persistDirectories({ directoryList, currentDir });
  }
});
