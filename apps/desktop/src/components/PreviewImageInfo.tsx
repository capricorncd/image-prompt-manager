import { desktop } from '../lib/desktop';
import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { t } from '../i18n';
import { cn } from '../lib/cn';
import { useAppStore } from '../stores/app-store';
import type { PNGMetadata, SDImageMetadata } from '../types/metadata';
import { MetadataFields } from './MetadataFields';

interface Form {
  saved: SDImageMetadata;
  draft: SDImageMetadata;
}

const standardFields = [
  'userComment', 'prompt', 'negativePrompt', 'steps', 'cfgScale', 'seed', 'sampler', 'size', 'model',
] as const;

function syncDetails(path: string, data: PNGMetadata) {
  const state = useAppStore.getState();
  if (!state.batchMode && state.selectedPath === path) {
    state.selectImage(path, data.parameters);
    state.setRawMetadata(data.tags);
  }
}

// The parent editor is keyed by file. Hiding the panel keeps this file's draft alive.
export function usePreviewInfo(path: string, open: boolean) {
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [restored, setRestored] = useState(false);
  const dirty = Boolean(form?.draft.standardEdited || form?.draft.timelineEdits);

  useEffect(() => {
    if (form || (!open && !restored)) return;
    const state = useAppStore.getState();
    if (!restored && !state.batchMode && state.selectedPath === path && state.metadata && state.editedMetadata) {
      setForm({ saved: state.metadata, draft: state.editedMetadata });
      return;
    }
    let active = true;
    setError('');
    desktop.readImageMetadata(path).then(data => {
      if (!active) return;
      if (!data?.parameters) throw new Error(t('preview.readFailed'));
      if (restored) syncDetails(path, data);
      setForm({ saved: data.parameters, draft: data.parameters });
      setRestored(false);
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { active = false; };
  }, [path, open, form, restored]);

  function change(draft: SDImageMetadata) {
    if (!form) return;
    const standardEdited = standardFields.some(key => draft[key] !== form.saved[key]);
    setForm({ saved: form.saved, draft: { ...draft, standardEdited } });
    setSaved(false);
    setError('');
  }

  async function save(revision: string) {
    if (!form || !dirty) return;
    setError('');
    try {
      const result = await desktop.writeImageMetadata(path, form.draft, revision);
      if (!result.ok || !result.meta || !result.revision) throw new Error(result.error || t('meta.saveFailed'));
      syncDetails(path, result.meta);
      setForm({ saved: result.meta.parameters, draft: result.meta.parameters });
      setSaved(true);
      return result.revision;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  function reloadAfterRestore() {
    setForm(null);
    setSaved(false);
    setRestored(true);
  }

  return { open, draft: form?.draft, dirty, error, saved, change, save, reloadAfterRestore };
}

interface Props {
  info: ReturnType<typeof usePreviewInfo>;
  disabled: boolean;
  onSave: () => void;
}

export function PreviewImageInfo({ info, disabled, onSave }: Props) {
  return (
    <aside
      id="preview-image-info"
      aria-label={t('meta.imageInfo')}
      className={cn(
        'col-start-2 row-start-2 row-end-4 min-h-0 w-[clamp(280px,29vw,400px)] max-w-[45vw] flex-col border-l border-zinc-700 bg-zinc-900',
        info.open ? 'flex' : 'hidden'
      )}
    >
      <h3 className="border-b border-zinc-800 px-3 py-2 text-sm font-medium text-zinc-200">
        {t('meta.imageInfo')}
      </h3>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        {info.draft ? (
          <fieldset disabled={disabled} className="min-w-0 space-y-3">
            <MetadataFields meta={info.draft} onChange={info.change} />
          </fieldset>
        ) : !info.error && <p role="status" className="text-sm text-zinc-400">{t('grid.loading')}</p>}
      </div>
      <div className="space-y-2 border-t border-zinc-800 p-3">
        {info.error && <p role="alert" className="break-words text-xs text-amber-300">{info.error}</p>}
        {info.saved && <p role="status" className="text-xs text-emerald-300">{t('preview.saved')}</p>}
        <button
          type="button"
          disabled={disabled || !info.dirty}
          onClick={onSave}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600/90 px-3 py-2 text-sm font-medium text-white enabled:hover:bg-emerald-600 disabled:opacity-40"
        >
          <Save size={16} />
          {t('preview.save')}
        </button>
      </div>
    </aside>
  );
}
