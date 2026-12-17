import logo from '../../build/icon.svg';
import { desktop } from '../lib/desktop';
import { useEffect, useState, useCallback, useRef } from 'react';
import { Copy, FolderOpen, Folder, EllipsisVertical, GripVertical, Pencil, Trash2, createLucideIcon } from 'lucide-react';
import { useAppStore } from '../stores/app-store';
import { cn } from '../lib/cn';
import { t } from '../i18n';
import { ActionMenu, type MenuTarget } from './ActionMenu';
import { useFileActions } from './useFileActions';
import { UiButton } from './ui';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { beginFolderDrag, type FolderDrop } from '../lib/folder-drag';
import { TransferImagesDialog } from './TransferImagesDialog';


const FolderPlusCorner = createLucideIcon('FolderPlusCorner', [
  ['path', { d: 'M16 17h6m-3-3v6m3-8.646V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9.354', key: 'folder' }],
]);

export async function handleOpenFolder() {
  const { setError, addDirectory, setCurrentDir } = useAppStore.getState();
  setError(null);
  try {
    const dir = await desktop.openDirectory();
    if (!dir) return;
    addDirectory(dir);
    if (dir !== useAppStore.getState().currentDir) setCurrentDir(dir);
  } catch (error) {
    setError(error instanceof Error ? error.message : String(error));
  }
}

export function DirectorySidebar() {
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [transfer, setTransfer] = useState<{ files: string[]; destination: string } | null>(null);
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
  const setError = useAppStore((s) => s.setError);

  useEffect(() => {
    if (editingDir) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingDir]);

  const handleSelectDir = (dir: string) => {
    if (currentDir === dir) return;
    setCurrentDir(dir);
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
      const result = await desktop.renameDirectory(editingDir, name);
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

  const sidebar = useRef<HTMLElement>(null);
  useEffect(() => {
    async function addPaths(paths: string[]) {
      setError(null);
      try {
        let first: string | null = null;
        for (const path of new Set(paths)) {
          const dir = await desktop.addDirectoryByPath(path);
          if (!dir) continue;
          addDirectory(dir);
          first ??= dir;
        }
        if (!first) setError(t('sidebar.dropFailed'));
        else setCurrentDir(first);
      } catch (error) {
        setError(String(error));
      }
    }
    const subscription = getCurrentWebview().onDragDropEvent(({ payload }) => {
      const bounds = sidebar.current?.getBoundingClientRect();
      if (!bounds || payload.type === 'leave') return setIsDraggingOver(false);
      const x = payload.position.x / devicePixelRatio;
      const y = payload.position.y / devicePixelRatio;
      const inside = x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom
        && !document.querySelector('dialog[open], [aria-modal="true"]');
      setIsDraggingOver(inside && payload.type !== 'drop');
      if (inside && payload.type === 'drop') void addPaths(payload.paths);
    });
    const receive = (event: Event) => {
      const { source, destination } = (event as CustomEvent<FolderDrop>).detail;
      if ('files' in source) {
        if (destination !== currentDir) setTransfer({ files: source.files, destination });
        return;
      }
      const list = [...directoryList];
      const from = list.indexOf(source.dir);
      const to = list.indexOf(destination);
      if (from < 0 || to < 0 || from === to) return;
      list.splice(from, 1);
      list.splice(to, 0, source.dir);
      setDirectoryListOrder(list);
    };
    window.addEventListener('ipm-folder-drop', receive);
    return () => {
      void subscription.then(unlisten => unlisten());
      window.removeEventListener('ipm-folder-drop', receive);
    };
  }, [addDirectory, currentDir, directoryList, setCurrentDir, setDirectoryListOrder, setError]);

  return (
    <aside ref={sidebar}
      className={cn(
        'flex w-60 shrink-0 flex-col border-r border-zinc-700 bg-zinc-900/80 transition-colors',
        isDraggingOver && 'bg-emerald-900/30 ring-1 ring-emerald-500/50 ring-inset'
      )}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-zinc-700 p-3">
        <img src={logo} alt="" className="size-7 shrink-0" draggable={false} />
        <span
          className="min-w-0 text-sm font-medium text-zinc-300"
          title={isDraggingOver ? t('sidebar.dropHintFull') : undefined}
        >
          {isDraggingOver ? t('sidebar.dropHint') : t('sidebar.folders')}
        </span>
        <UiButton
          variant="ghost"
          size="sm"
          className="ml-auto size-8 shrink-0 p-0 text-emerald-300 hover:bg-emerald-900/50 hover:text-emerald-200"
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
          const isEditing = editingDir === dir;
          return (
            <div
              key={dir}
              role="button"
              tabIndex={0}
              data-folder={dir}
              aria-current={isActive ? true : undefined}
              onPointerDown={e => { if (!isEditing) beginFolderDrag(e, { dir }); }}
              onClick={() => handleSelectDir(dir)}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  handleSelectDir(dir);
                }
              }}
              onDoubleClick={() => handleStartRename(dir)}
              className={cn(
                'flex w-full select-none items-center gap-2 rounded-lg data-[drop]:ring-1 data-[drop]:ring-emerald-500 px-2 py-1.5 text-left text-sm',
                isActive ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200',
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
          { label: t('sidebar.openFolder'), icon: FolderOpen, onSelect: () => run(() => desktop.openListedFolder(menu.path)) },
          { label: t('sidebar.renameFolder'), icon: Pencil, onSelect: () => handleStartRename(menu.path) },
          { label: t('file.copyPath'), icon: Copy, onSelect: () => copyPath(menu.path) },
          {
            label: t('sidebar.removeFolder'), icon: Trash2, danger: true,
            onSelect: () => run(async () => {
              await desktop.removeDirectory(menu.path);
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
