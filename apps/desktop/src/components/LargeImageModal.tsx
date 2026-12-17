import { desktop } from '../lib/desktop';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  Copy, FlipHorizontal2, Folder, FolderOpen, PanelRight, PanelRightClose,
  RectangleHorizontal, RectangleVertical, RotateCcwSquare, Trash2, X,
} from 'lucide-react';
import type { EditableImage, ImageRecipe, ImageSaveMode } from '../types/image-edit';
import { t } from '../i18n';
import { useAppStore } from '../stores/app-store';
import { revealAfterPreview } from '../lib/image-list';
import { cn } from '../lib/cn';
import {
  changeCrop,
  cropRatio,
  drawEditedImage,
  imageMatrix,
  largestCrop,
  orientedSize,
  pixelCrop,
  presetDimensions,
  presets,
  rotateSelection,
} from '../lib/image-crop';
import type { Crop, Handle, Preset, Size } from '../lib/image-crop';
import { DeleteImageDialog } from './DeleteImageDialog';
import { useFileActions } from './useFileActions';
import { ImageRating } from './ImageRating';
import { PreviewImageInfo, usePreviewInfo } from './PreviewImageInfo';

interface Props {
  open: boolean;
  path: string | null;
  onClose: () => void;
  onDeleted?: (file: string) => void;
  title?: string;
  allowNavigation?: boolean;
  currentIndex?: number;
  total?: number;
  onPrev?: () => void;
  onNext?: () => void;
}

const cropOptions: readonly Preset[] = ['free', ...presets];
const blank: Size = { width: 1, height: 1 };
function initial(size: Size, saved?: ImageRecipe | null): ImageRecipe {
  // Recoverable edits are decoded from the original backup. The crop has the displayed output dimensions.
  const crop = saved?.crop ?? largestCrop(size, null);
  return {
    turns: saved?.turns ?? 0,
    flipped: saved?.flipped ?? false,
    portrait: crop.width === crop.height ? (saved?.portrait ?? true) : crop.height > crop.width,
    preset: saved?.preset ?? 'free',
    crop,
  };
}
const handles = ['nw', 'ne', 'sw', 'se'] as const;

function Tool({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 min-w-8 shrink-0 items-center justify-center rounded px-2 text-xs tabular-nums hover:bg-zinc-700 focus-visible:outline-emerald-400',
        active ? 'bg-emerald-900 text-emerald-200 ring-1 ring-emerald-700 ring-inset' : 'text-zinc-300'
      )}
    >
      {children}
    </button>
  );
}

export function LargeImageModal(props: Props) {
  if (!props.open || !props.path) return null;
  return <OpenImageModal {...props} path={props.path} />;
}

const saveModeKey = 'image-prompt-manager:save-mode';

function useViewerFlag(key: string) {
  const [enabled, setEnabled] = useState(() => {
    try {
      return localStorage.getItem(key) === 'true';
    } catch {
      return false;
    }
  });

  function change(next: boolean) {
    setEnabled(next);
    try {
      localStorage.setItem(key, String(next));
    } catch {
      // Keep the current viewer usable if local storage is unavailable.
    }
  }

  return [enabled, change] as const;
}

function ViewerSwitch({ label, checked, disabled, onChange }: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex h-8 shrink-0 items-center gap-2 rounded px-1 text-xs text-zinc-300 focus-visible:outline-emerald-400 disabled:opacity-40"
    >
      <span aria-hidden="true" className={cn(
        'flex h-4 w-7 items-center rounded-full p-0.5',
        checked ? 'bg-emerald-600' : 'bg-zinc-600'
      )}>
        <span className={cn('size-3 rounded-full bg-white transition-transform', checked && 'translate-x-3')} />
      </span>
      {label}
    </button>
  );
}

function readSaveMode(): ImageSaveMode {
  try {
    return localStorage.getItem(saveModeKey) === 'permanent' ? 'permanent' : 'recoverable';
  } catch {
    return 'recoverable';
  }
}

function OpenImageModal(props: Props & { path: string }) {
  const [saveMode, setSaveMode] = useState(readSaveMode);
  const [infoOpen, changeInfoOpen] = useViewerFlag('image-prompt-manager:preview-info-open');
  const [editMode, changeEditMode] = useViewerFlag('image-prompt-manager:preview-edit-mode');

  function changeSaveMode(mode: ImageSaveMode) {
    setSaveMode(mode);
    try {
      if (mode === 'permanent') localStorage.setItem(saveModeKey, mode);
      else localStorage.removeItem(saveModeKey);
    } catch {
      // The current viewer still works if local storage is unavailable.
    }
  }

  return (
    <ImageEditor
      key={props.path}
      {...props}
      editMode={editMode}
      onEditModeChange={changeEditMode}
      saveMode={saveMode}
      onSaveModeChange={changeSaveMode}
      infoOpen={infoOpen}
      onInfoOpenChange={changeInfoOpen}
    />
  );
}

function ImageEditor({
  path,
  title,
  allowNavigation,
  onPrev,
  onNext,
  currentIndex,
  total,
  onClose: dismiss,
  onDeleted,
  editMode,
  onEditModeChange,
  saveMode,
  onSaveModeChange,
  infoOpen,
  onInfoOpenChange,
}: Props & {
  path: string;
  editMode: boolean;
  onEditModeChange: (enabled: boolean) => void;
  saveMode: ImageSaveMode;
  onSaveModeChange: (mode: ImageSaveMode) => void;
  infoOpen: boolean;
  onInfoOpenChange: (open: boolean) => void;
}) {
  const info = usePreviewInfo(path, infoOpen);
  const infoLabel = t(infoOpen ? 'preview.hide' : 'preview.show');
  const [source, setSource] = useState<{ element: HTMLImageElement; data: EditableImage } | null>(null);
  const [recipe, setRecipe] = useState<ImageRecipe>(() => initial(blank));
  const [baseline, setBaseline] = useState<ImageRecipe>(() => initial(blank));
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { copyPath, run, notice } = useFileActions();
  const [loadVersion, setLoadVersion] = useState(0);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [viewport, setViewport] = useState<Size>(blank);
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: number;
    handle: Handle;
    x: number;
    y: number;
    start: Crop;
    scale: number;
  } | null>(null);
  const locked = useRef(false);
  const paths = useAppStore((s) => s.imagePaths);
  const index = currentIndex ?? paths.indexOf(path);
  const count = total ?? paths.length;
  const imageSize = source
    ? { width: source.element.naturalWidth, height: source.element.naturalHeight }
    : blank;
  const size = orientedSize(imageSize, recipe.turns);
  const fileSize = source ? source.data.appliedSize ?? imageSize : null;
  const nextRecipe = { ...recipe, crop: pixelCrop(recipe.crop, size) };
  const dirty = nextRecipe.turns !== baseline.turns || nextRecipe.flipped !== baseline.flipped ||
    nextRecipe.portrait !== baseline.portrait || nextRecipe.preset !== baseline.preset ||
    (['x', 'y', 'width', 'height'] as const).some(key => nextRecipe.crop[key] !== baseline.crop[key]);
  const hasPendingEdits = dirty || (editMode && Boolean(source?.data.hasUnappliedDraft));
  const editable = Boolean(source?.data.editable);
  const editing = editMode && editable;
  // The source may be the original backup. Preview only the crop, without discarding pending changes.
  const frame = editing ? { x: 0, y: 0, ...size } : nextRecipe.crop;
  const scale = Math.min(viewport.width / frame.width, viewport.height / frame.height, 1);
  const [a, b, c, d, tx, ty] = imageMatrix(imageSize, recipe);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const resize = () =>
      setViewport({ width: Math.max(1, el.clientWidth - 32), height: Math.max(1, el.clientHeight - 32) });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    let url = '';
    async function load() {
      try {
        const data = await desktop.readEditableImage(path);
        if (!active) return;
        url = URL.createObjectURL(new Blob([new Uint8Array(data.bytes)], { type: data.mime }));
        const element = new Image();
        element.src = url;
        await element.decode();
        if (!active) return;
        const start = initial({ width: element.naturalWidth, height: element.naturalHeight }, data.recipe);
        setRecipe(start);
        setBaseline(start);
        setSource({ element, data });
      } catch (error) {
        if (active) {
          setFailed(true);
          setMessage(error instanceof Error ? error.message : String(error));
        }
      }
    }
    void load();
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, loadVersion]);

  function onClose() {
    dismiss();
    revealAfterPreview(path);
  }

  async function confirmDiscardInfo() {
    if (!info.dirty || await desktop.confirm(t('preview.discard'))) return true;
    onInfoOpenChange(true);
    return false;
  }

  async function saveInfo() {
    if (!source || locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      const revision = await info.save(source.data.revision);
      if (revision) {
        setSource({ ...source, data: { ...source.data, revision } });
        useAppStore.getState().setImageRevision(path, revision);
      }
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function leave(action?: () => void, mode: ImageSaveMode = 'recoverable') {
    if (!action || locked.current) return;
    // Closing on the same photo leaves an untouched draft in the main details panel.
    const keepsDraft = action === onClose && info.draft === useAppStore.getState().editedMetadata;
    locked.current = true;
    try {
      if (!keepsDraft && !(await confirmDiscardInfo())) return;
      if (editable && hasPendingEdits && mode === 'permanent' &&
        !(await desktop.confirm(t('edit.confirmOverwrite') + '\n\n' + (title ?? path)))) return;
    } catch (e) {
      setMessage(String(e));
      return;
    } finally {
      locked.current = false;
    }
    if (editable && hasPendingEdits) {
      void commit(mode, action);
    } else {
      action();
    }
  }

  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (confirmDelete || e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key.startsWith('Arrow') && e.target instanceof HTMLElement &&
        (e.target.closest('input, textarea, select, [role="menu"]') || e.target.isContentEditable)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        leave(onClose);
      } else if (editing && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        if (locked.current || dragging || e.repeat) return;
        const preset = recipe.preset as Preset;
        if (e.key === 'ArrowUp') {
          choose(preset, !recipe.portrait);
        } else {
          const next = (cropOptions.indexOf(preset) + 1) % cropOptions.length;
          choose(cropOptions[next], recipe.portrait);
        }
      } else if (allowNavigation && count > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        leave(e.key === 'ArrowLeft' ? onPrev : onNext, saveMode);
      }
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });

  function resetEdits() {
    setMessage('');
    setRecipe(baseline);
  }

  function choose(preset: Preset, portrait: boolean) {
    const ratio = cropRatio(preset, portrait);
    const keepSquare = preset === '1:1' && recipe.preset === preset && portrait !== recipe.portrait;
    setMessage('');
    setRecipe({ ...recipe, preset, portrait, crop: ratio && !keepSquare ? largestCrop(size, ratio) : recipe.crop });
  }
  function flip() {
    setMessage('');
    setRecipe({
      ...recipe,
      flipped: !recipe.flipped,
      crop: { ...recipe.crop, x: size.width - recipe.crop.x - recipe.crop.width },
    });
  }
  function rotate() {
    setMessage('');
    setRecipe({
      ...recipe,
      turns: (recipe.turns + (recipe.flipped ? 3 : 1)) % 4,
      portrait: recipe.preset === 'free' || recipe.preset === '1:1' ? recipe.portrait : !recipe.portrait,
      crop: rotateSelection(recipe.crop, size),
    });
  }
  function begin(e: ReactPointerEvent, handle: Handle) {
    if (busy || !editing || e.button !== 0 || !stage.current) return;
    e.preventDefault();
    e.stopPropagation();
    stage.current.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, handle, x: e.clientX, y: e.clientY, start: { ...recipe.crop }, scale };
    setDragging(true);
    setMessage('');
  }
  function move(e: ReactPointerEvent) {
    const d = drag.current;
    if (locked.current || !d || d.id !== e.pointerId) return;
    const crop = changeCrop(
      d.start,
      d.handle,
      (e.clientX - d.x) / d.scale,
      (e.clientY - d.y) / d.scale,
      size,
      cropRatio(recipe.preset as Preset, recipe.portrait)
    );
    setRecipe((prev) => ({ ...prev, crop }));
  }
  function end(e: ReactPointerEvent) {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (stage.current?.hasPointerCapture(e.pointerId)) stage.current.releasePointerCapture(e.pointerId);
  }
  async function commit(mode: ImageSaveMode | 'restore', afterSave?: () => void) {
    const restore = mode === 'restore';
    if (!source || locked.current) return;
    locked.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (restore && (!(await confirmDiscardInfo()) || !(await desktop.confirm(t('edit.restoreConfirm'))))) return;
      let revision: string;
      const next = restore ? initial(imageSize) : nextRecipe;
      if (restore) {
        revision = await desktop.restoreEditedImage(path, source.data.revision);
        info.reloadAfterRestore();
      } else {
        const canvas = drawEditedImage(source.element, recipe, next.crop);
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(t('edit.failed')))), source.data.mime, 0.96)
        );
        if (blob.type !== source.data.mime) throw new Error(t('edit.viewOnly'));
        revision = await desktop.saveEditedImage(
          path,
          source.data.revision,
          next,
          new Uint8Array(await blob.arrayBuffer()),
          mode
        );
      }
      setSource(null);
      setFailed(false);
      setLoadVersion(value => value + 1);
      const state = useAppStore.getState();
      state.setImageRevision(path, revision);
      if (state.selectedPath === path)
        state.setRawMetadata({
          ...state.rawMetadata,
          ImageWidth: next.crop.width,
          ImageHeight: next.crop.height,
        });
      setMessage(t(restore ? 'edit.restored' : 'edit.saved'));
      afterSave?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const divider = <span className="mx-1 h-5 w-px shrink-0 bg-zinc-700" aria-hidden="true" />;
  const rect = recipe.crop;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3"
      onClick={() => leave(onClose)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="large-image-title"
    >
      <section
        className="grid h-[94vh] w-[94vw] max-w-[1800px] min-w-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)_auto_auto] overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="col-span-2 grid h-12 grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] items-center border-b border-zinc-700 px-3">
          <span className="text-xs text-zinc-400 tabular-nums">
            {index >= 0 && count > 0 ? `${index + 1} / ${count}` : ''}
          </span>
          <h2
            id="large-image-title"
            title={title ?? path}
            className="truncate text-center text-sm font-medium text-zinc-200"
          >
            {title ?? path.replace(/^.*[/\\]/, '')}
          </h2>
          <div className="flex items-center justify-end gap-1">
            <ImageRating file={path} />
            <button
              type="button"
              title={infoLabel}
              aria-label={infoLabel}
              aria-expanded={infoOpen}
              aria-controls="preview-image-info"
              onClick={() => onInfoOpenChange(!infoOpen)}
              className={cn(
                'rounded p-1.5 hover:bg-zinc-700 focus-visible:outline-emerald-400',
                infoOpen ? 'text-emerald-300' : 'text-zinc-400 hover:text-zinc-100'
              )}
            >
              {infoOpen ? <PanelRightClose size={18} /> : <PanelRight size={18} />}
            </button>
            <button
              type="button"
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-700"
              aria-label={t('meta.close')}
              disabled={busy}
              onClick={() => leave(onClose)}
            >
              <X size={18} />
            </button>
          </div>
        </header>
        <div
          ref={host}
          className="relative col-start-1 row-start-2 flex min-h-0 min-w-0 items-center justify-center overflow-hidden bg-zinc-950"
        >
          {source ? (
            <div
              ref={stage}
              className="relative touch-none overflow-hidden select-none"
              style={{ width: frame.width * scale, height: frame.height * scale }}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
              onLostPointerCapture={end}
            >
              <img
                src={source.element.src}
                alt=""
                draggable={false}
                className="pointer-events-none absolute top-0 left-0 max-w-none origin-top-left"
                style={{
                  width: imageSize.width * scale,
                  height: imageSize.height * scale,
                  transform: `matrix(${a}, ${b}, ${c}, ${d}, ${(tx - frame.x) * scale}, ${(ty - frame.y) * scale})`,
                }}
              />
              {editing && (
                <div
                  aria-label={t('edit.move')}
                  data-crop
                  className={cn('absolute cursor-move border border-white/80', dragging && 'border-white')}
                  style={{
                    left: rect.x * scale,
                    top: rect.y * scale,
                    width: rect.width * scale,
                    height: rect.height * scale,
                    boxShadow: '0 0 0 9999px rgb(0 0 0 / 60%)',
                  }}
                  onPointerDown={(e) => begin(e, 'move')}
                >
                  {dragging && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3"
                    >
                      {Array.from({ length: 9 }, (_, i) => (
                        <span key={i} className="border-[0.5px] border-white/30" />
                      ))}
                    </div>
                  )}
                  {handles.map((handle) => (
                    <span
                      key={handle}
                      data-handle={handle}
                      title={t('edit.resize')}
                      className={cn(
                        'absolute z-10 h-4 w-4 border-white',
                        handle.startsWith('n') ? 'top-0 border-t-[3px]' : 'bottom-0 border-b-[3px]',
                        handle.endsWith('w') ? 'left-0 border-l-[3px]' : 'right-0 border-r-[3px]',
                        handle === 'nw' || handle === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize'
                      )}
                      onPointerDown={(e) => begin(e, handle)}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <span className="text-sm text-zinc-400">{t(failed ? 'edit.failed' : 'edit.loading')}</span>
          )}
          {(message || (editMode && source && !editable)) && (
            <div
              role="status"
              className="pointer-events-none absolute bottom-2 max-w-[95%] rounded bg-zinc-900/95 px-3 py-1 text-center text-xs text-zinc-200"
            >
              {message || t('edit.viewOnly')}
            </div>
          )}
        </div>
        <div className="col-start-1 row-start-3 flex items-center justify-end bg-zinc-950 px-3 pb-1">
          {fileSize && (
            <span className="mr-auto text-xs text-zinc-400 tabular-nums">
              {fileSize.width} × {fileSize.height} px
            </span>
          )}
          <button type="button" aria-label={t('grid.revealFile')} title={t('grid.revealFile')}
            onClick={() => run(() => desktop.revealImage(path))}
            className="group grid size-8 place-items-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-emerald-400">
            <Folder size={18} aria-hidden="true" className="group-hover:hidden" />
            <FolderOpen size={18} aria-hidden="true" className="hidden group-hover:block" />
          </button>
          <button type="button" aria-label={t('file.copyPath')} title={t('file.copyPath')}
            onClick={() => copyPath(path)}
            className="grid size-8 place-items-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-emerald-400">
            <Copy size={18} aria-hidden="true" />
          </button>
          <button type="button" aria-label={t('grid.deleteImage')} title={t('grid.deleteImage')}
            disabled={busy} onClick={() => setConfirmDelete(true)}
            className="grid size-8 place-items-center rounded text-red-400 hover:bg-red-950 hover:text-red-300 focus-visible:outline-red-400 disabled:opacity-40">
            <Trash2 size={18} aria-hidden="true" />
          </button>
        </div>
        <PreviewImageInfo info={info} disabled={busy || !source} onSave={saveInfo} />
        <footer className="col-span-2 row-start-4 flex min-w-0 items-center gap-2 border-t border-zinc-700 px-3 py-2">
          <ViewerSwitch
            label={t('edit.mode')}
            checked={editMode}
            disabled={busy || dragging}
            onChange={onEditModeChange}
          />
          {editMode && (
            <fieldset
              disabled={!editable || busy}
              className={cn('image-edit-tools -mb-2 h-10 min-w-0 flex-1 overflow-x-auto disabled:opacity-45', !source && 'invisible')}
            >
              <div className="flex items-center gap-1">
                <Tool label={t('edit.flip')} onClick={flip}>
                  <FlipHorizontal2 size={18} />
                </Tool>
                <Tool label={t('edit.rotate')} onClick={rotate}>
                  <RotateCcwSquare size={18} />
                </Tool>
                {divider}
                <Tool
                  label={t('edit.portrait')}
                  active={recipe.portrait}
                  onClick={() => choose(recipe.preset as Preset, true)}
                >
                  <RectangleVertical size={18} />
                </Tool>
                <Tool
                  label={t('edit.landscape')}
                  active={!recipe.portrait}
                  onClick={() => choose(recipe.preset as Preset, false)}
                >
                  <RectangleHorizontal size={18} />
                </Tool>
                {divider}
                {cropOptions.map((p) => {
                  const label = p === 'free' ? t('edit.free') : presetDimensions(p, recipe.portrait).join(':');
                  return (
                    <Tool
                      key={p}
                      label={label}
                      active={recipe.preset === p}
                      onClick={() => choose(p, recipe.portrait)}
                    >
                      {label}
                    </Tool>
                  );
                })}
              </div>
            </fieldset>
          )}
          {source?.data.recipe && (
            <button
              type="button"
              className="ml-auto shrink-0 rounded px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-700"
              disabled={busy || dragging}
              onClick={() => void commit('restore')}
            >
              {t('edit.restore')}
            </button>
          )}
          {editMode && (
            <>
              <ViewerSwitch
                label={t('edit.overwrite')}
                checked={saveMode === 'permanent'}
                disabled={!editable || busy}
                onChange={overwrite => onSaveModeChange(overwrite ? 'permanent' : 'recoverable')}
              />
              <button
                type="button"
                className="shrink-0 rounded bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-40"
                disabled={!editable || busy || (!hasPendingEdits && !(saveMode === 'permanent' && source?.data.recipe))}
                onClick={() => void commit(saveMode)}
              >
                {t('meta.save')}
              </button>
              <button
                type="button"
                className="shrink-0 rounded bg-zinc-700 px-3 py-1.5 text-sm text-zinc-100 enabled:hover:bg-zinc-600 disabled:opacity-40"
                disabled={!editable || busy || dragging || !dirty}
                onClick={resetEdits}
              >
                {t('edit.reset')}
              </button>
            </>
          )}
        </footer>
        {notice}
        {confirmDelete && (
          <DeleteImageDialog file={path} unsavedEdits={info.dirty || (editable && hasPendingEdits)}
            onClose={() => setConfirmDelete(false)} onDeleted={onDeleted ?? dismiss} />
        )}
      </section>
    </div>
  );
}
