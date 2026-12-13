import { useEffect, useState, useCallback, useRef } from 'react';
import { Copy, FolderOpen, Folder, EllipsisVertical, GripVertical, Pencil, Trash2, createLucideIcon } from 'lucide-react';
import { useAppStore } from '../stores/app-store';
import { cn } from '../lib/cn';
import { t } from '../i18n';
import { ActionMenu, type MenuTarget } from './ActionMenu';
import { useFileActions } from './useFileActions';
import { UiButton } from './ui';
import { IMAGE_DRAG_TYPE } from '../../shared/image-transfer';
import { TransferImagesDialog } from './TransferImagesDialog';

const REORDER_TYPE = 'application/x-directory-list-item';

const FolderPlusCorner = createLucideIcon('FolderPlusCorner', [
  ['path', { d: 'M16 17h6m-3-3v6m3-8.646V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9.354', key: 'folder' }],
]);

export function DirectorySidebar() {
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [draggingDir, setDraggingDir] = useState<string | null>(null);
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<{ files: string[]; destination: string } | null>(null);
  const draggedDirRef = useRef<string | null>(null);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const { copyPath, run, notice } = useFileActions();
  const [editingDir, setEditingDir] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [renameError, setRenameError] = useState('');
  const [renaming, setRenaming] = useState(false);
  const editInputRef = useRef<HTMLInputElement | null>(null);
  const directoryList = useAppStore((s) => s.directoryList);
  const currentDir = useAppStore((s) => s.currentDir);
  const addDirectory = useAppStore((s) => s.addDirectory);
  const removeDirectory = useAppStore((s) => s.removeDirectory);
  const setDirectoryListOrder = useAppStore((s) => s.setDirectoryListOrder);
  const replaceDirectoryPath = useAppStore((s) => s.replaceDirectoryPath);
  const setCurrentDir = useAppStore((s) => s.setCurrentDir);
  useAppStore((s) => s.locale);
  const resetOnDirChange = useAppStore((s) => s.resetOnDirChange);
  const setError = useAppStore((s) => s.setError);

  useEffect(() => {
    if (editingDir) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingDir]);

  const handleOpenFolder = async () => {
    setError(null);
    try {
      const dir = await window.electronAPI.openDirectory();
      if (!dir) return;
      addDirectory(dir);
      if (dir !== useAppStore.getState().currentDir) setCurrentDir(dir);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleSelectDir = (dir: string) => {
    if (currentDir === dir) return;
    setCurrentDir(dir);
    resetOnDirChange();
  };

  const handleStartRename = useCallback((dir: string) => {
    const base = dir.replace(/^.*[/\\]/, '') || dir;
    if (renaming) return;
    setRenameError('');
    setEditingDir(dir);
    setEditName(base);
  }, [renaming]);

  const handleCancelRename = useCallback(() => {
    setEditingDir(null);
    setEditName('');
  }, []);

  async function handleCommitRename() {
    if (!editingDir || renaming) return;
    const name = editName.trim();
    if (!name || name === editingDir.replace(/^.*[/\\]/, '')) {
      handleCancelRename();
      return;
    }
    setRenaming(true);
    setRenameError('');
    try {
      const result = await window.electronAPI.renameDirectory(editingDir, name);
      if (!result.ok || !result.newPath) throw new Error(result.error || t('sidebar.renameFolder'));
      replaceDirectoryPath(editingDir, result.newPath);
      handleCancelRename();
    } catch (error) {
      setRenameError(error instanceof Error ? error.message : String(error));
      editInputRef.current?.focus();
    } finally {
      setRenaming(false);
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    // 内部列表排序拖拽：不接管，让列表行自己成为 drop 目标
    if (!e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes(REORDER_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDraggingOver(false);
  };

  const handleRowDragStart = useCallback((e: React.DragEvent, dir: string) => {
    e.dataTransfer.setData(REORDER_TYPE, dir);
    e.dataTransfer.effectAllowed = 'move';
    draggedDirRef.current = dir;
    setDraggingDir(dir);
  }, []);

  const handleRowDragEnd = useCallback(() => {
    draggedDirRef.current = null;
    setDraggingDir(null);
    setDropTargetDir(null);
  }, []);

  const handleRowDragOver = useCallback((e: React.DragEvent, dir: string) => {
    const images = e.dataTransfer.types.includes(IMAGE_DRAG_TYPE);
    if (!images && !e.dataTransfer.types.includes(REORDER_TYPE)) return;
    e.preventDefault();
    if (images && dir === currentDir) {
      e.dataTransfer.dropEffect = 'none';
      setDropTargetDir(null);
      return;
    }
    e.dataTransfer.dropEffect = 'move';
    setDropTargetDir(dir);
  }, [currentDir]);

  const handleRowDragLeave = useCallback((e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTargetDir(null);
  }, []);

  const handleRowDrop = useCallback(
    (e: React.DragEvent, toDir: string) => {
      if (e.dataTransfer.types.includes(IMAGE_DRAG_TYPE)) {
        e.preventDefault();
        e.stopPropagation();
        setDropTargetDir(null);
        if (toDir === currentDir) return;
        try {
          const data: unknown = JSON.parse(e.dataTransfer.getData(IMAGE_DRAG_TYPE));
          if (!Array.isArray(data)) return;
          const selected = new Set(data);
          const files = useAppStore.getState().imagePaths.filter(path => selected.has(path));
          if (files.length) setTransfer({ files, destination: toDir });
        } catch {
          // Ignore drops that did not originate from the image grid.
        }
        return;
      }
      if (!e.dataTransfer.types.includes(REORDER_TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      setDropTargetDir(null);
      setDraggingDir(null);
      const fromDir = draggedDirRef.current ?? e.dataTransfer.getData(REORDER_TYPE);
      draggedDirRef.current = null;
      if (!fromDir || fromDir === toDir) return;
      const list = [...directoryList];
      const fromIdx = list.indexOf(fromDir);
      const toIdx = list.indexOf(toDir);
      if (fromIdx === -1 || toIdx === -1) return;
      list.splice(fromIdx, 1);
      const insertIdx = fromIdx < toIdx ? toIdx - 1 : toIdx;
      list.splice(insertIdx, 0, fromDir);
      setDirectoryListOrder(list);
    },
    [currentDir, directoryList, setDirectoryListOrder]
  );

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (e.dataTransfer.types.includes(REORDER_TYPE)) return;
    if (!e.dataTransfer.types.includes('Files')) return;
    setError(null);
    try {
      // Read native paths synchronously while the drop event still owns the files.
      const files = e.dataTransfer.files.length
        ? Array.from(e.dataTransfer.files)
        : Array.from(e.dataTransfer.items, item => item.getAsFile()).filter(file => file !== null);
      const paths = new Set(files.map(file => window.electronAPI.getPathForDroppedFile(file)).filter(Boolean));
      let first: string | null = null;
      for (const path of paths) {
        const dir = await window.electronAPI.addDirectoryByPath(path);
        if (!dir) continue;
        addDirectory(dir);
        first ??= dir;
      }
      if (!first) {
        setError(t('sidebar.dropFailed'));
      } else if (first !== useAppStore.getState().currentDir) {
        setCurrentDir(first);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <aside
      className={cn(
        'flex w-60 shrink-0 flex-col border-r border-zinc-700 bg-zinc-900/80 transition-colors',
        isDraggingOver && 'bg-emerald-900/30 ring-1 ring-emerald-500/50 ring-inset'
      )}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-zinc-700 p-3">
        <FolderOpen className="h-5 w-5 shrink-0 text-zinc-400" />
        <span
          className="min-w-0 text-sm font-medium text-zinc-300"
          title={isDraggingOver ? t('sidebar.dropHintFull') : undefined}
        >
          {isDraggingOver ? t('sidebar.dropHint') : t('sidebar.folders')}
        </span>
        <UiButton
          variant="ghost"
          size="sm"
          className="ml-auto size-8 shrink-0 p-0"
          onClick={handleOpenFolder}
          aria-label={t('sidebar.openFolder')}
          title={t('sidebar.openFolder')}
        >
          <FolderPlusCorner className="size-5" aria-hidden="true" />
        </UiButton>
      </div>
      <div className="flex flex-1 flex-col gap-1 overflow-y-auto p-2">
        {directoryList.map((dir) => {
          const name = dir.replace(/^.*[/\\]/, '') || dir;
          const isActive = currentDir === dir;
          const isDragging = draggingDir === dir;
          const isDropTarget = dropTargetDir === dir;
          const isEditing = editingDir === dir;
          return (
            <div
              key={dir}
              role="button"
              tabIndex={0}
              draggable={!isEditing}
              onDragStart={(e) => handleRowDragStart(e, dir)}
              onDragEnd={handleRowDragEnd}
              onDragOver={(e) => handleRowDragOver(e, dir)}
              onDragLeave={handleRowDragLeave}
              onDrop={(e) => handleRowDrop(e, dir)}
              onClick={() => handleSelectDir(dir)}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  handleSelectDir(dir);
                }
              }}
              onDoubleClick={() => handleStartRename(dir)}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm',
                isActive ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200',
                isDragging && 'opacity-50',
                isDropTarget && 'ring-1 ring-emerald-500/60 ring-inset'
              )}
              title={dir}
            >
              <GripVertical
                className="h-4 w-4 shrink-0 cursor-grab text-zinc-500 active:cursor-grabbing"
                aria-hidden
              />
              <Folder className="h-4 w-4 shrink-0" />
              {isEditing ? (
                <div className="min-w-0 flex-1">
                  <input
                    aria-label={t('sidebar.renameFolder')}
                    readOnly={renaming}
                    ref={editInputRef}
                    value={editName}
                    onChange={(e) => { setEditName(e.target.value); setRenameError(''); }}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || renaming) return;
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCommitRename();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        handleCancelRename();
                      }
                    }}
                    onBlur={() => { if (!renaming) handleCancelRename(); }}
                    className="w-full rounded border border-zinc-600 bg-zinc-800/80 px-2 py-1 text-sm text-zinc-200 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/50 focus:outline-none"
                  />
                  {renameError && <p role="alert" className="mt-1 break-words text-xs text-amber-300">{renameError}</p>}
                </div>
              ) : (
                <span className="min-w-0 flex-1 truncate">{name}</span>
              )}
              {!isEditing && (
                <UiButton
                  variant="ghost"
                  size="sm"
                  className="border-none p-0.5"
                  aria-expanded={menu?.path === dir}
                  onClick={e => {
                    e.stopPropagation();
                    setMenu(menu?.path === dir ? null : { trigger: e.currentTarget, path: dir });
                  }}
                  onDoubleClick={(e) => e.stopPropagation()}
                  aria-label={t('sidebar.more') + ' · ' + name}
                  aria-haspopup="menu"
                  title={t('sidebar.more')}
                >
                  <EllipsisVertical className="h-4 w-4" />
                </UiButton>
              )}
            </div>
          );
        })}
      </div>
      {menu && (
        <ActionMenu target={menu} onDismiss={setMenu} actions={[
          { label: t('sidebar.openFolder'), icon: FolderOpen, onSelect: () => run(() => window.electronAPI.openListedFolder(menu.path)) },
          { label: t('sidebar.renameFolder'), icon: Pencil, onSelect: () => handleStartRename(menu.path) },
          { label: t('file.copyPath'), icon: Copy, onSelect: () => copyPath(menu.path) },
          {
            label: t('sidebar.removeFolder'), icon: Trash2, danger: true,
            onSelect: () => run(async () => {
              await window.electronAPI.removeDirectory(menu.path);
              removeDirectory(menu.path);
            }),
          },
        ]} />
      )}
      {notice}
      {transfer && <TransferImagesDialog {...transfer} onDismiss={() => setTransfer(null)} />}
    </aside>
  );
}
