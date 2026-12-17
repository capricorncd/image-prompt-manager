import { desktop } from '../lib/desktop';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  RotateCcw,
  RotateCw,
  Columns2,
  Download,
  Grid2X2,
  Grid3X3,
  LayoutGrid,
  LoaderCircle,
  Rows2,
  Save,
  X,
} from 'lucide-react';
import { t } from '../i18n';
import { available, layouts, planCollage, type Layout } from '../lib/collage-layout';
import {
  initialCell,
  loadThumbnails,
  renderPng,
  type CellEdit,
  type CollageItem,
} from '../lib/collage-render';
import { CollagePreview, type PreviewMode } from './CollagePreview';

const icons = { horizontal: Columns2, vertical: Rows2, grid4: Grid2X2, grid9: Grid3X3, auto: LayoutGrid };
const settingsKey = 'image-prompt-manager:collage';
function readSettings(): { gap: number; color: string } {
  try {
    const value = JSON.parse(localStorage.getItem(settingsKey) ?? '{}');
    return {
      gap: Number.isSafeInteger(value?.gap) && value.gap >= 0 ? value.gap : 4,
      color: /^#[0-9a-f]{6}$/i.test(value?.color) ? value.color : '#ffffff',
    };
  } catch {
    return { gap: 4, color: '#ffffff' };
  }
}

interface Props {
  files: string[];
  directory: string;
  onSavedHere: () => void;
  onClose: () => void;
}

export function CollageDialog({ files, directory, onSavedHere, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const [settings] = useState(readSettings);
  const [gapText, setGapText] = useState(String(settings.gap));
  const [color, setColor] = useState(settings.color);
  const [layout, setLayout] = useState<Layout>('auto');
  const [items, setItems] = useState<CollageItem[]>([]);
  const [loaded, setLoaded] = useState(0);
  const [mode, setMode] = useState<PreviewMode>('adjust');
  const [active, setActive] = useState(-1);
  const chosen = items[active];
  const cellEdit = chosen?.edit ?? initialCell;
  const [busy, setBusy] = useState<'current' | 'other' | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const gap = gapText === '' ? NaN : Number(gapText);
  const validGap = Number.isSafeInteger(gap) && gap >= 0;
  const plan = useMemo(() => planCollage(items, layout, gap), [items, layout, gap]);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(settingsKey, JSON.stringify({ gap: validGap ? gap : readSettings().gap, color }));
    } catch {
      /* Storage may be unavailable. */
    }
  }, [gap, validGap, color]);

  useEffect(() => {
    const controller = new AbortController();
    let owned: CollageItem[] = [];
    loadThumbnails(files, controller.signal, setLoaded)
      .then((result) => {
        if (controller.signal.aborted) {
          result.forEach((item) => item.thumbnail.close());
        } else {
          owned = result;
          setItems(result);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(String(e.message ?? e));
      });
    return () => {
      controller.abort();
      owned.forEach((item) => item.thumbnail.close());
    };
  }, [files]);

  useEffect(() => {
    setSaved('');
  }, [items, plan, color]);

  function reorder(from: number, to: number) {
    if (lock.current || from === to || !items[from] || !items[to]) return;
    setItems((previous) => {
      const next = [...previous];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      return next;
    });
    setActive(to);
  }

  function editCell(index: number, change: Partial<CellEdit>) {
    if (lock.current) return;
    setItems((previous) =>
      previous.map((item, i) => (i === index ? { ...item, edit: { ...item.edit, ...change } } : item))
    );
  }

  async function save(destination: 'current' | 'other') {
    if (!plan || lock.current) return;
    lock.current = true;
    setBusy(destination);
    setError('');
    setSaved('');
    try {
      const outputDir = destination === 'current' ? directory : await desktop.chooseOutputDirectory();
      if (!outputDir) return;
      const bytes = await renderPng(items, plan, color);
      const result = await desktop.saveCollage(directory, outputDir, bytes);
      setSaved(result.path);
      if (result.savedHere) onSavedHere();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="collage-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!lock.current) onClose();
      }}
      className="m-auto h-[94vh] max-h-none w-[94vw] max-w-none flex-col overflow-x-hidden overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 text-zinc-200 shadow-2xl open:flex backdrop:bg-black/70"
    >
      <header className="flex shrink-0 items-center gap-3 border-b border-zinc-700 px-5 py-3">
        <h2 id="collage-title" className="text-base font-semibold">
          {t('collage.title')}
        </h2>
        <span className="text-xs text-zinc-400">{t('grid.count', { n: files.length })}</span>
        <button
          type="button"
          disabled={!!busy}
          onClick={onClose}
          aria-label={t('meta.close')}
          className="ml-auto rounded p-1 text-zinc-400 hover:bg-zinc-800"
        >
          <X size={18} />
        </button>
      </header>
      <div className="grid flex-1 grid-rows-[minmax(12rem,1fr)_auto] gap-4 p-4 sm:min-h-0 sm:grid-cols-[minmax(0,1fr)_13rem] sm:grid-rows-[minmax(0,1fr)]">
        <div className="flex min-h-0 min-w-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 p-3">
          {plan ? (
            <CollagePreview
              items={items}
              plan={plan}
              color={color}
              mode={mode}
              active={active}
              disabled={!!busy}
              onSelect={setActive}
              onMove={reorder}
              onEdit={editCell}
              onError={setError}
            />
          ) : (
            <p className="text-sm text-zinc-400" role="status">
              {!validGap
                ? t('collage.invalidGap')
                : items.length
                  ? t('collage.tooLarge')
                  : error
                    ? t('collage.previewFailed')
                    : `${t('edit.loading')} ${loaded} / ${files.length}`}
            </p>
          )}
        </div>
        <fieldset disabled={!!busy} className="min-w-0 space-y-4 sm:overflow-y-auto">
          <div role="group" aria-label={t('collage.layout')}>
            <div className="mb-2 text-xs font-medium text-zinc-400">{t('collage.layout')}</div>
            <div className="grid grid-cols-2 gap-1.5">
              {layouts.map((key) => {
                const Icon = icons[key];
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!available(key, files.length)}
                    aria-pressed={key === layout}
                    onClick={() => setLayout(key)}
                    className="flex items-center justify-center gap-1.5 rounded border border-zinc-700 px-1.5 py-2 text-xs hover:bg-zinc-800 disabled:opacity-35 aria-pressed:border-emerald-600 aria-pressed:bg-emerald-950 aria-pressed:text-emerald-200"
                  >
                    <Icon size={14} />
                    {t('collage.' + key)}
                  </button>
                );
              })}
            </div>
            {plan?.square && <p className="mt-2 text-xs text-zinc-400">{t('collage.squareHint')}</p>}
          </div>
          <label className="flex items-center justify-between gap-2 text-sm">
            {t('collage.gap')}
            <span className="flex items-center gap-1.5 text-xs text-zinc-400">
              <input
                aria-label={t('collage.gap')}
                type="number"
                min="0"
                step="1"
                value={gapText}
                onChange={(e) => setGapText(e.target.value)}
                className="w-16 rounded border border-zinc-600 bg-zinc-800 px-2 py-1.5 text-zinc-100"
              />{' '}
              px
            </span>
          </label>
          <label className="flex items-center justify-between gap-2 text-sm">
            {t('collage.color')}
            <span className="flex items-center gap-2 font-mono text-xs text-zinc-400">
              {color.toUpperCase()}
              <input
                aria-label={t('collage.color')}
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-7 w-9 cursor-pointer rounded border border-zinc-600 bg-zinc-800 p-0.5"
              />
            </span>
          </label>
        </fieldset>
      </div>
      <fieldset disabled={!!busy} className="mx-4 mb-4 shrink-0 space-y-2 rounded-lg border border-zinc-700 p-3">
        <div
          role="tablist"
          aria-label={t('collage.operation')}
          className="mx-auto flex w-fit rounded bg-zinc-950 p-0.5"
          onKeyDown={(e) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
            e.preventDefault();
            let next: PreviewMode = mode === 'sort' ? 'adjust' : 'sort';
            if (e.key === 'Home') next = 'sort';
            if (e.key === 'End') next = 'adjust';
            setMode(next);
            e.currentTarget.querySelector<HTMLButtonElement>(`#collage-tab-${next}`)?.focus();
          }}
        >
          {(['sort', 'adjust'] as const).map((action) => (
            <button
              type="button"
              key={action}
              id={`collage-tab-${action}`}
              role="tab"
              aria-selected={action === mode}
              aria-controls="collage-panel"
              tabIndex={action === mode ? 0 : -1}
              onClick={() => setMode(action)}
              className="rounded px-2.5 py-1 text-xs text-zinc-400 aria-selected:bg-zinc-700 aria-selected:text-white"
            >
              {t('collage.' + action)}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id="collage-panel"
          aria-labelledby={`collage-tab-${mode}`}
          className="flex flex-wrap items-center justify-center gap-2"
        >
          {mode === 'sort' ? (
            <>
              <select
                aria-label={t('collage.cell')}
                value={active}
                onChange={(e) => setActive(Number(e.target.value))}
                className="min-w-0 max-w-[min(18rem,100%)] truncate rounded border border-zinc-600 bg-zinc-800 px-2 py-1 text-xs"
              >
                <option value={-1}>{t('collage.selectCell')}</option>
                {items.map((item, i) => (
                  <option key={item.path} value={i}>
                    {i + 1}. {item.path.split(/[\\/]/).pop()}
                  </option>
                ))}
              </select>
              <button
                type="button"
                title={t('collage.earlier')}
                aria-label={t('collage.earlier')}
                disabled={!chosen || active === 0}
                onClick={() => reorder(active, active - 1)}
                className="rounded border border-zinc-600 p-1 disabled:opacity-30"
              >
                <ArrowLeft size={15} />
              </button>
              <button
                type="button"
                title={t('collage.later')}
                aria-label={t('collage.later')}
                disabled={!chosen || active === items.length - 1}
                onClick={() => reorder(active, active + 1)}
                className="rounded border border-zinc-600 p-1 disabled:opacity-30"
              >
                <ArrowRight size={15} />
              </button>
            </>
          ) : (
            <fieldset
              disabled={!chosen || !plan}
              aria-label={t('collage.adjust')}
              className="flex min-w-0 flex-wrap items-center justify-center gap-x-3 gap-y-2 text-xs disabled:opacity-45"
            >
              <div role="radiogroup" aria-label={t('collage.fit')} className="flex rounded bg-zinc-950 p-0.5">
                {(['auto', 'contain', 'cover'] as const).map((fit) => (
                  <label key={fit} className="relative">
                    <input
                      type="radio"
                      name="collage-fit"
                      value={fit}
                      checked={cellEdit.fit === fit}
                      onChange={() => editCell(active, { fit })}
                      className="peer sr-only"
                    />
                    <span className="block rounded px-2 py-1 text-zinc-400 peer-checked:bg-zinc-700 peer-checked:text-white peer-focus-visible:outline">
                      {t('collage.fit.' + fit)}
                    </span>
                  </label>
                ))}
              </div>
              <label className="flex items-center gap-2">
                {t('collage.zoom')}
                <input
                  type="range"
                  aria-label={t('collage.zoom')}
                  min={25}
                  max={400}
                  step={5}
                  value={Math.round(cellEdit.zoom * 100)}
                  onChange={(e) => editCell(active, { zoom: Number(e.target.value) / 100 })}
                  className="w-24 accent-emerald-500"
                />
                <span className="w-9 tabular-nums">{Math.round(cellEdit.zoom * 100)}%</span>
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title={t('edit.rotate')}
                  aria-label={t('edit.rotate')}
                  className="rounded p-1 hover:bg-zinc-700"
                  onClick={() => editCell(active, { turns: (cellEdit.turns + 3) % 4 })}
                >
                  <RotateCcw size={15} />
                </button>
                <span className="w-7 text-center tabular-nums">{cellEdit.turns * 90}°</span>
                <button
                  type="button"
                  title={t('collage.cw')}
                  aria-label={t('collage.cw')}
                  className="rounded p-1 hover:bg-zinc-700"
                  onClick={() => editCell(active, { turns: (cellEdit.turns + 1) % 4 })}
                >
                  <RotateCw size={15} />
                </button>
              </div>
              <button
                type="button"
                onClick={() => editCell(active, initialCell)}
                className="rounded px-2 py-1 text-zinc-300 hover:bg-zinc-700"
              >
                {t('collage.reset')}
              </button>
            </fieldset>
          )}
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="mx-4 mb-2 max-h-16 overflow-y-auto text-xs break-all text-amber-300">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="mx-4 mb-2 text-xs break-all text-emerald-300">
          {t('collage.saved')} {saved}
        </p>
      )}
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-zinc-700 px-4 py-3">
        <span className="mr-auto text-xs text-zinc-400">
          {plan && `PNG · ${plan.width} × ${plan.height} px`}
        </span>
        <button
          type="button"
          disabled={!plan || !!busy}
          onClick={() => void save('other')}
          className="inline-flex items-center gap-2 rounded border border-zinc-600 px-3 py-2 text-xs hover:bg-zinc-800 disabled:opacity-50"
        >
          {busy === 'other' ? (
            <LoaderCircle size={14} className="motion-safe:animate-spin" />
          ) : (
            <Download size={14} />
          )}
          {t('collage.other')}
        </button>
        <button
          type="button"
          disabled={!plan || !!busy}
          onClick={() => void save('current')}
          className="inline-flex items-center gap-2 rounded bg-emerald-600 px-3 py-2 text-xs text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          {busy === 'current' ? (
            <LoaderCircle size={14} className="motion-safe:animate-spin" />
          ) : (
            <Save size={14} />
          )}
          {t('collage.current')}
        </button>
      </footer>
    </dialog>
  );
}
