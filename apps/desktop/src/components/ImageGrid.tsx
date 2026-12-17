import logo from '../../build/icon.svg';
import { handleOpenFolder } from './DirectorySidebar';
import { convertFileSrc } from '@tauri-apps/api/core';
import { desktop } from '../lib/desktop';
import { forwardRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes } from 'react';
// TODO: 删除这个依赖，一次性全部加载，不分页
import { FixedSizeGrid as Grid, type GridChildComponentProps } from 'react-window';
import { ArrowUpToLine, CheckSquare, FolderOpen, LayoutGrid, Maximize2, RefreshCw, Square, Trash2 } from 'lucide-react';
import { persistLastView, useAppStore } from '../stores/app-store';
import { cn } from '../lib/cn';
import { t } from '../i18n';
import { ActionMenu, type MenuTarget } from './ActionMenu';
import { useFileActions } from './useFileActions';
import { DeleteImageDialog } from './DeleteImageDialog';
import { CollageDialog } from './CollageDialog';
import { LargeImageModal } from './LargeImageModal';
import { beginFolderDrag } from '../lib/folder-drag';
import { revealImage, useImageList, useVisibleImages, type ImageSort } from '../lib/image-list';
import { stars } from '../stores/image-ratings';

const GAP = 8;
const MIN_CELL_SIZE = 100;
const CAPTION_HEIGHT = 24;
const SCROLLBAR_WIDTH = 12;
const GridContent = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(({ style, ...props }, ref) => (
  <div {...props} ref={ref} style={{ ...style, height: Number(style?.height ?? 0) + 48 }} />
));

interface CellProps {
  columnIndex: number;
  rowIndex: number;
  style: React.CSSProperties;
}

// Keep visible image elements mounted when selection or metadata changes.
function ImageCell({ data: renderCell, columnIndex, rowIndex, style }: GridChildComponentProps<(props: CellProps) => React.ReactElement>) {
  return renderCell({ columnIndex, rowIndex, style });
}

export function ImageGrid() {
  const currentDir = useAppStore((s) => s.currentDir);
  const imagePaths = useVisibleImages();
  const { query, rating, sort, revealPath } = useImageList();
  const imageRevisions = useAppStore(s => s.imageRevisions);
  const hasMore = useAppStore((s) => s.hasMore);
  const totalImageCount = useAppStore((s) => s.totalImageCount);
  const loading = useAppStore((s) => s.loading);
  const selectedPath = useAppStore((s) => s.selectedPath);
  const batchMode = useAppStore((s) => s.batchMode);
  const batchSelectedPaths = useAppStore((s) => s.batchSelectedPaths);
  const setImagePaths = useAppStore((s) => s.setImagePaths);
  const clearImages = useAppStore((s) => s.clearImages);
  const setLoading = useAppStore((s) => s.setLoading);
  const selectImage = useAppStore((s) => s.selectImage);
  const setBatchMode = useAppStore((s) => s.setBatchMode);
  const selectThumbnail = useAppStore((s) => s.selectThumbnail);
  const selectionAnchor = useAppStore((s) => s.batchSelectionAnchor);
  const setBatchSelection = useAppStore((s) => s.setBatchSelection);
  const locale = useAppStore((s) => s.locale);
  const setRawMetadata = useAppStore((s) => s.setRawMetadata);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const { run, notice } = useFileActions();
  const listRequest = useRef(0);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<Grid>(null);
  const gridViewport = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 800, height: 560 });
  const [pathToDelete, setPathToDelete] = useState<string | null>(null);
  const [viewer, setViewer] = useState<{ paths: string[]; index: number } | null>(null);
  const [collageFiles, setCollageFiles] = useState<string[] | null>(null);

  useLayoutEffect(() => {
    function rememberView() {
      persistLastView(viewer?.paths[viewer.index] ?? useImageList.getState().revealPath);
    }
    if (currentDir && totalImageCount !== null) rememberView();
    window.addEventListener('beforeunload', rememberView);
    return () => window.removeEventListener('beforeunload', rememberView);
  }, [viewer, currentDir, totalImageCount, selectedPath, batchSelectedPaths, revealPath]);

  const loadPage = useCallback(async (restoreSelection = false) => {
    if (!currentDir) return;
    const request = ++listRequest.current;
    setLoading(true);
    try {
      const { entries, total } = await desktop.listImages(currentDir);
      const state = useAppStore.getState();
      if (request !== listRequest.current || state.currentDir !== currentDir) return;
      setImagePaths(entries, total);
      const saved = state.folderSelections[currentDir];
      if (restoreSelection && saved) revealImage(saved);
    } catch (error) {
      if (request === listRequest.current && useAppStore.getState().currentDir === currentDir) {
        useAppStore.getState().setError(String(error));
      }
    } finally {
      if (request === listRequest.current && useAppStore.getState().currentDir === currentDir) setLoading(false);
    }
  }, [currentDir, setImagePaths, setLoading]);

  useEffect(() => {
    if (!currentDir) return;
    loadPage(true);
  }, [currentDir, loadPage]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = (): void => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) setSize({ width: w, height: h });
    };
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    updateSize();
    return () => ro.disconnect();
  }, [currentDir]);

  const handleRefresh = useCallback(() => {
    if (!currentDir || loading) return;
    clearImages();
    loadPage();
  }, [currentDir, loading, clearImages, loadPage]);

  const selectedPaths = useMemo(
    () => new Set(batchSelectedPaths.map(path => path.replace(/\\/g, '/'))),
    [batchSelectedPaths]
  );
  const orderedSelection = useMemo(
    () => imagePaths.filter(path => selectedPaths.has(path.replace(/\\/g, '/'))),
    [imagePaths, selectedPaths]
  );
  const selectedCount = orderedSelection.length;
  const allSelected = imagePaths.length > 0 && selectedCount === imagePaths.length;

  useLayoutEffect(() => {
    if (!useImageList.getState().revealPath) gridRef.current?.scrollTo({ scrollTop: 0 });
  }, [currentDir, query, rating, sort]);

  useEffect(() => {
    if (batchMode && !loading && orderedSelection.length !== batchSelectedPaths.length) {
      setBatchSelection(orderedSelection);
    }
  }, [batchMode, loading, orderedSelection, batchSelectedPaths, setBatchSelection]);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedCount > 0 && !allSelected;
    }
  }, [selectedCount, allSelected, batchMode]);

  const showMetadata = useCallback(async (path: string | null) => {
    if (!path) {
      useAppStore.setState({ metadataRequest: null });
      selectImage(null, null);
      setRawMetadata({});
      return;
    }
    const request = { path };
    useAppStore.setState({ metadataRequest: request });
    const requestedBatchMode = useAppStore.getState().batchMode;
    const isCurrent = () => {
      const state = useAppStore.getState();
      return request === state.metadataRequest && state.currentDir === currentDir && state.batchMode === requestedBatchMode;
    };
    try {
      const meta = await desktop.readImageMetadata(path);
      const state = useAppStore.getState();
      if (isCurrent() && state.imagePaths.includes(path) && (!state.batchMode || state.batchSelectedPaths.includes(path))) {
        selectImage(path, meta.parameters);
        setRawMetadata(meta.tags);
      }
    } catch (error) {
      if (isCurrent()) useAppStore.getState().setError(error instanceof Error ? error.message : String(error));
    } finally {
      if (useAppStore.getState().metadataRequest === request) useAppStore.setState({ metadataRequest: null });
    }
  }, [currentDir, selectImage, setRawMetadata]);

  const handleSelect = useCallback((path: string, keys: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>) => {
    const gesture = keys.shiftKey ? 'range' : (keys.ctrlKey || keys.metaKey) ? 'toggle' : 'single';
    selectThumbnail(path, gesture, imagePaths);
    const state = useAppStore.getState();
    if (state.batchMode && !state.batchSelectedPaths.includes(path)) {
      if (!state.selectedPath || !state.batchSelectedPaths.includes(state.selectedPath)) {
        void showMetadata(state.batchSelectedPaths[0] ?? null);
      }
      return;
    }
    void showMetadata(path);
  }, [imagePaths, selectThumbnail, showMetadata]);

  const changeBatchMode = useCallback((enabled: boolean) => {
    useAppStore.setState({ metadataRequest: null });
    setBatchMode(enabled);
  }, [setBatchMode]);

  useEffect(() => {
    if (!batchMode) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return;
      if (document.querySelector('dialog[open], [role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      changeBatchMode(false);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [batchMode, changeBatchMode]);

  function selectAll(checked: boolean) {
    setBatchSelection(checked ? imagePaths : []);
    if (!checked) {
      void showMetadata(null);
    } else if (!selectedPath || !imagePaths.includes(selectedPath)) {
      void showMetadata(imagePaths[0]);
    }
  }

  const openLargeImage = useCallback((file: string) => {
    const index = imagePaths.indexOf(file);
    // Keep browsing this result set while ratings are being edited in the viewer.
    if (index >= 0) setViewer({ paths: imagePaths, index });
  }, [imagePaths]);

  function stepViewer(step: number) {
    setViewer(current => current && {
      ...current, index: (current.index + step + current.paths.length) % current.paths.length,
    });
  }

  function advanceAfterDelete(file: string) {
    setViewer(current => {
      if (!current) return null;
      const paths = current.paths.filter(path => path !== file);
      return paths.length ? { paths, index: Math.min(current.index, paths.length - 1) } : null;
    });
  }

  const { width: gridWidth, height: gridHeight } = size;
  const widthForColumns = Math.max(1, gridWidth - SCROLLBAR_WIDTH - GAP);
  const columnCount = Math.max(1, Math.floor((widthForColumns + GAP) / (MIN_CELL_SIZE + GAP)));
  const columnWidth = widthForColumns / columnCount;
  const rowHeight = columnWidth + GAP + CAPTION_HEIGHT;
  const rowCount = Math.ceil(imagePaths.length / columnCount) || 1;

  useLayoutEffect(() => {
    if (!revealPath) return;
    useImageList.setState({ revealPath: null });
    const index = imagePaths.indexOf(revealPath);
    if (index < 0) return;

    if (!batchMode || !useAppStore.getState().batchSelectedPaths.includes(revealPath)) {
      selectThumbnail(revealPath, 'single', imagePaths);
    }
    // The grid's bottom padding is outside react-window's row bounds.
    const rowIndex = Math.floor(index / columnCount);
    const scrollTop = gridViewport.current?.scrollTop ?? 0;
    if (rowIndex * rowHeight + GAP < scrollTop || (rowIndex + 1) * rowHeight > scrollTop + gridHeight) {
      gridRef.current?.scrollToItem({ rowIndex, align: 'auto' });
    }

    // Preserve unsaved fields when returning to the same image and ignore stale reads.
    if (selectedPath === revealPath) useAppStore.setState({ metadataRequest: null });
    else void showMetadata(revealPath);
  }, [revealPath, imagePaths, columnCount, rowHeight, gridHeight, batchMode, selectedPath, selectThumbnail, showMetadata]);

  const renderCell = useCallback(
    ({ columnIndex, rowIndex, style }: CellProps) => {
      const index = rowIndex * columnCount + columnIndex;
      const path = imagePaths[index];
      if (!path) return <div style={style} />;
      const name = path.replace(/^.*[/\\]/, '');
      const isSelected = batchMode ? selectedPaths.has(path.replace(/\\/g, '/')) : (selectionAnchor ?? selectedPath) === path;
      return (
        <div
          style={{
            ...style,
            left: Number(style.left) + GAP,
            top: Number(style.top) + GAP,
            width: Number(style.width) - GAP,
            height: Number(style.height) - GAP,
          }}
          className="flex flex-col"
        >
          <div
            role="button"
            tabIndex={0}
            onPointerDown={e => beginFolderDrag(e, { files: batchMode && isSelected ? orderedSelection : [path] })}
            onClick={(e) => {
              if (batchMode || e.detail < 2 || !isSelected) handleSelect(path, e);
            }}
            onDoubleClick={(e) => {
              if (batchMode || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
              if (!(e.target as Element).closest('button')) openLargeImage(path);
            }}
            onContextMenu={e => {
              e.preventDefault();
              setMenu({ trigger: e.currentTarget, path, point: { x: e.clientX, y: e.clientY } });
            }}
            onKeyDown={(e) => {
              if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                handleSelect(path, e);
              }
            }}
            className={cn(
              'flex flex-1 cursor-pointer select-none flex-col overflow-hidden rounded-lg border-2 bg-zinc-800/80 transition-colors',
              isSelected
                ? 'border-emerald-500 ring-2 ring-emerald-500/25'
                : 'border-transparent hover:border-zinc-600'
            )}
          >
            <div className="group relative flex aspect-square items-center justify-center overflow-hidden p-1">
              <img
                draggable={false}
                src={`${convertFileSrc('image', 'ipm')}?path=${encodeURIComponent(path)}&v=${imageRevisions[path] ?? ''}`}
                alt=""
                className="h-full w-full object-contain"
                loading="lazy"
                decoding="async"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (batchMode) handleSelect(path, e);
                  else setPathToDelete(path);
                }}
                className={cn(
                  'absolute top-1 left-1 flex h-6 w-6 items-center justify-center rounded bg-zinc-800/90 focus:ring-2 focus:outline-none',
                  !batchMode && 'pointer-events-none opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:opacity-100',
                  batchMode
                    ? 'text-zinc-100 hover:bg-zinc-700 focus:ring-emerald-500 aria-pressed:bg-emerald-600 aria-pressed:text-white'
                    : 'text-red-400 hover:bg-red-600/90 hover:text-white focus:ring-red-500'
                )}
                title={batchMode ? t('grid.selectImage') : t('grid.deleteImage')}
                aria-label={batchMode ? t('grid.selectImage') + ' · ' + name : t('sidebar.remove')}
                aria-pressed={batchMode ? isSelected : undefined}
              >
                {batchMode ? (
                  isSelected ? (
                    <CheckSquare className="h-3.5 w-3.5" />
                  ) : (
                    <Square className="h-3.5 w-3.5" />
                  )
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openLargeImage(path);
                }}
                className={cn(
                  'absolute top-1 right-1 flex h-6 w-6 items-center justify-center rounded bg-zinc-800/90 text-zinc-400',
                  'opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100',
                  'hover:bg-zinc-700 hover:text-zinc-200 focus:ring-2 focus:ring-emerald-500 focus:outline-none'
                )}
                title={t('meta.viewLarge')}
                aria-label={t('meta.viewLarge')}
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <span className="truncate px-1 pb-1 text-center text-xs text-zinc-400" title={name}>
              {name}
            </span>
          </div>
        </div>
      );
    },
    [
      imagePaths,
      columnCount,
      imageRevisions,
      selectedPath,
      batchMode,
      selectedPaths,
      orderedSelection,
      locale,
      handleSelect,
      selectionAnchor,
      openLargeImage,
    ]
  );

  if (!currentDir) {
    return (
      <main className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-zinc-900 p-4 text-center">
        <img src={logo} alt="" className="size-16" draggable={false} />
        <h1 className="text-lg font-semibold tracking-tight text-zinc-100">Image Prompt Manager</h1>
        <button type="button" onClick={handleOpenFolder}
          className="mt-1 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white">
          <FolderOpen size={16} />{t('sidebar.openFolder')}
        </button>
      </main>
    );
  }

  return (
    <main className="@container flex min-w-0 flex-1 flex-col overflow-hidden bg-zinc-900">
      <div className="image-list-toolbar shrink-0 items-center border-b border-zinc-700 px-3 py-1">
        <span className="truncate text-sm text-zinc-400 [grid-area:count]">
          {query.trim() || rating !== null
            ? t('grid.filteredCount', { n: imagePaths.length, total: totalImageCount ?? 0 })
            : totalImageCount == null && hasMore
            ? t('grid.countMore', { n: imagePaths.length })
            : t('grid.count', { n: totalImageCount ?? imagePaths.length })}
        </span>
        <div className="image-list-filters flex min-w-0 items-center gap-1 [grid-area:filters]">
          <input type="search" aria-label={t('grid.search')} placeholder={t('grid.search')} value={query}
            onChange={e => useImageList.setState({ query: e.target.value })}
            className="min-w-16 flex-1 rounded border border-zinc-600 bg-zinc-800 px-2 py-1 text-xs" />
          <select aria-label={t('grid.ratingFilter')} value={rating ?? ''}
            onChange={e => useImageList.setState({ rating: e.target.value === '' ? null : Number(e.target.value) })}>
            <option value="">{t('grid.allRatings')}</option>
            <option value="0">{t('grid.unrated')}</option>
            {stars.map(n => <option key={n} value={n}>{t('grid.stars', { n })}</option>)}
          </select>
          <select aria-label={t('grid.sort')} value={sort}
            onChange={e => useImageList.setState({ sort: e.target.value as ImageSort })}>
            {(['nameAsc', 'nameDesc', 'ratingDesc', 'ratingAsc'] as const).map(value =>
              <option key={value} value={value}>{t('grid.' + value)}</option>
            )}
          </select>
        </div>
        {(batchMode || loading) && (
          <div className="flex flex-wrap items-center justify-end gap-2 [grid-area:actions]">
            {loading && <span className="text-xs text-zinc-500">{t('grid.loading')}</span>}
            {batchMode && selectedCount >= 2 && (
              <button
                type="button"
                onClick={() => setCollageFiles(orderedSelection)}
                className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs text-emerald-300 hover:bg-zinc-800"
              >
                <LayoutGrid size={14} />
                {t('collage.title')}
              </button>
            )}
            {batchMode && (
              <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-zinc-300">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  className="size-3.5 accent-emerald-500"
                  checked={allSelected}
                  disabled={loading || imagePaths.length === 0}
                  onChange={(e) => selectAll(e.currentTarget.checked)}
                />
                {t('grid.selectAll')}
              </label>
            )}
          </div>
        )}
        <div className="flex h-9 items-center justify-end gap-2 whitespace-nowrap [grid-area:batch]">
          <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-zinc-300">
            <input
              type="checkbox"
              className="size-3.5 accent-emerald-500"
              checked={batchMode}
              disabled={loading}
              aria-keyshortcuts={batchMode ? 'Escape' : undefined}
              onChange={(e) => changeBatchMode(e.currentTarget.checked)}
            />
            {t('grid.batchMode')}
          </label>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading}
            className={cn(
              'flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-xs text-zinc-400 transition-colors',
              'hover:bg-zinc-700/80 hover:text-zinc-200 disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-zinc-400'
            )}
            title={t('grid.refreshTitle')}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            {t('grid.refresh')}
          </button>
        </div>
      </div>
      <div ref={containerRef} className="relative min-h-0 flex-1">
        <Grid
          ref={gridRef}
          outerRef={gridViewport}
          className="image-grid-scroll"
          innerElementType={GridContent}
          itemData={renderCell}
          onScroll={({ scrollTop }) => setScrolled(scrollTop > 0)}
          columnCount={columnCount}
          columnWidth={columnWidth}
          rowCount={rowCount}
          rowHeight={rowHeight}
          height={gridHeight}
          width={gridWidth}
          overscanRowCount={3}
          style={{ overflowX: 'hidden', overflowY: 'scroll' }}
        >
          {ImageCell}
        </Grid>
        {!loading && !imagePaths.length && (query.trim() || rating !== null) && (
          <p className="pointer-events-none absolute inset-x-3 top-8 text-center text-sm text-zinc-500">{t('grid.noMatches')}</p>
        )}
        {scrolled && (
          <button type="button" title={t('grid.backToTop')} aria-label={t('grid.backToTop')}
            onClick={() => gridRef.current?.scrollTo({ scrollTop: 0 })}
            className="absolute right-5 bottom-2 grid size-8 place-items-center rounded-full border border-zinc-600 bg-zinc-800 text-zinc-200 shadow hover:bg-zinc-700">
            <ArrowUpToLine size={16} />
          </button>
        )}
      </div>

      {menu && (
        <ActionMenu target={menu} onDismiss={setMenu} actions={[
          { label: t('meta.viewLarge'), icon: Maximize2, onSelect: () => openLargeImage(menu.path) },
          { label: t('grid.revealFile'), icon: FolderOpen, onSelect: () => run(() => desktop.revealImage(menu.path)) },
        ]} />
      )}
      {notice}
      {collageFiles && (
        <CollageDialog files={collageFiles} directory={currentDir} onSavedHere={() => void loadPage()} onClose={() => setCollageFiles(null)} />
      )}
      <LargeImageModal
        open={viewer !== null}
        path={viewer ? viewer.paths[viewer.index] : null}
        onClose={() => setViewer(null)}
        onDeleted={advanceAfterDelete}
        currentIndex={viewer?.index}
        total={viewer?.paths.length}
        allowNavigation={true}
        onPrev={() => stepViewer(-1)}
        onNext={() => stepViewer(1)}
      />

      {pathToDelete && (
        <DeleteImageDialog key={pathToDelete} file={pathToDelete} onClose={() => setPathToDelete(null)}
          onDeleted={() => setPathToDelete(null)}
        />
      )}
    </main>
  );
}
