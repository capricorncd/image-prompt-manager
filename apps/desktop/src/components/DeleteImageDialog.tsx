import { desktop } from '../lib/desktop';
import { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../stores/app-store';
import { updateRatingPaths } from '../stores/image-ratings';
import { t } from '../i18n';

interface Props {
  file: string;
  unsavedEdits?: boolean;
  onDeleted: (file: string) => void;
  onClose: () => void;
}

export function DeleteImageDialog({ file, unsavedEdits, onDeleted, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [hasHistory, setHasHistory] = useState<boolean | null>(null);
  const [includeHistory, setIncludeHistory] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    dialog.current?.showModal();
    desktop.hasEditHistory(file).then(found => {
      if (active) setHasHistory(found);
    }).catch(() => {
      if (active) {
        setHasHistory(false);
        setError(t('grid.historyCheckFailed'));
      }
    });
    return () => { active = false; };
  }, [file]);

  async function confirm() {
    if (deleting || hasHistory === null) return;
    setDeleting(true);
    try {
      const result = await desktop.deleteFile(file, hasHistory && includeHistory);
      if (result.ok) {
        updateRatingPaths([{ originalPath: file }]);
        useAppStore.getState().removeImagePaths([file]);
        onDeleted(file);
        return;
      }
      if (result.historyTrashed) {
        setHasHistory(false);
        setIncludeHistory(false);
        setError(t('grid.onlyHistoryTrashed') + ' ' + (result.error ?? ''));
      } else {
        setError(result.error ?? t('grid.deleteFailed'));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="delete-confirm-title" aria-describedby="delete-confirm-description"
      onCancel={e => { e.preventDefault(); if (!deleting) onClose(); }}
      onClick={e => { if (e.target === e.currentTarget && !deleting) onClose(); }}
      className="m-auto w-96 max-w-[90vw] rounded-lg border border-zinc-600 bg-zinc-900 p-0 text-zinc-200 shadow-xl backdrop:bg-black/60">
      <div className="p-4">
        <h2 id="delete-confirm-title" className="text-sm font-medium">{t('grid.deleteImage')}</h2>
        <p id="delete-confirm-description" className="mt-2 text-sm">{t('grid.deleteConfirm')}</p>
        <p className="mt-1 break-all text-xs text-zinc-400" title={file}>{file.replace(/^.*[/\\]/, '')}</p>
        {unsavedEdits && <p className="mt-2 text-xs text-amber-300">{t('grid.discardEdits')}</p>}
        {hasHistory && (
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={includeHistory} disabled={deleting}
              onChange={e => setIncludeHistory(e.currentTarget.checked)} className="accent-emerald-500" />
            {t('grid.trashHistory')}
          </label>
        )}
        {error && <p role="alert" className="mt-2 break-words text-xs text-amber-300">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={deleting}
            className="rounded bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700">{t('grid.cancel')}</button>
          <button type="button" onClick={confirm} disabled={deleting || hasHistory === null}
            className="rounded bg-red-600 px-3 py-1.5 text-sm text-white hover:bg-red-500 disabled:opacity-50">
            {deleting ? t('grid.deleting') : t('grid.confirmDelete')}
          </button>
        </div>
      </div>
    </dialog>
  );
}
