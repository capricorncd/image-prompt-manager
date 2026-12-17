import { desktop } from '../lib/desktop';
import { useEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { TransferResult } from '../../shared/image-transfer';
import { t } from '../i18n';
import { useAppStore } from '../stores/app-store';
import { updateRatingPaths } from '../stores/image-ratings';

interface Props {
  files: string[];
  destination: string;
  onDismiss: () => void;
}

const basename = (file: string) => file.replace(/^.*[/\\]/, '');

export function TransferImagesDialog({ files, destination, onDismiss }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copy, setCopy] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<TransferResult | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  async function submit() {
    if (running || result) return;
    setRunning(true);
    setError('');
    try {
      const response = await desktop.transferImages(files, destination, copy);
      updateRatingPaths(response.completed.map(originalPath => ({
        originalPath, newPath: destination.replace(/[/\\]+$/, '') + '/' + basename(originalPath),
      })), copy);
      if (!copy && response.completed.length) useAppStore.getState().removeImagePaths(response.completed);
      if (response.conflicts.length || response.errors.length) setResult(response);
      else onDismiss();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="transfer-title"
      onCancel={(e) => { e.preventDefault(); if (!running) onDismiss(); }}
      className="m-auto w-96 max-w-[90vw] rounded-lg border border-zinc-700 bg-zinc-900 p-4 text-sm text-zinc-200 shadow-xl backdrop:bg-black/60"
    >
      <h2 id="transfer-title" className="font-medium">
        {t(copy ? 'transfer.copyTitle' : 'transfer.moveTitle', { n: files.length })}
      </h2>
      <p className="mt-2 break-all text-xs text-zinc-400">{destination}</p>
      {files.length === 1 && <p className="mt-2 break-all">{basename(files[0])}</p>}
      {result ? (
        <section role="status" className="mt-3 max-h-[40vh] overflow-auto text-xs">
          <p>{t('transfer.completed', { n: result.completed.length })}</p>
          {result.conflicts.length > 0 && (
            <p className="mt-2 break-words text-amber-300">
              {t('transfer.conflicts')} {result.conflicts.map(basename).join(', ')}
            </p>
          )}
          {result.errors.map(({ file, message }) => (
            <p key={file} className="mt-2 break-all text-amber-300">{basename(file)} — {message}</p>
          ))}
        </section>
      ) : (
        <label className="mt-4 flex items-center gap-2">
          <input type="checkbox" checked={copy} disabled={running} onChange={(e) => setCopy(e.target.checked)} />
          {t('transfer.copyOption')}
        </label>
      )}
      {error && <p role="alert" className="mt-2 break-all text-xs text-amber-300">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" disabled={running} onClick={onDismiss} className="rounded px-3 py-1.5 hover:bg-zinc-800">
          {t(result ? 'meta.close' : 'grid.cancel')}
        </button>
        {!result && (
          <button type="button" disabled={running} aria-busy={running} onClick={() => void submit()}
            className="inline-flex items-center gap-2 rounded bg-emerald-600 px-3 py-1.5 text-white hover:bg-emerald-500 disabled:opacity-60">
            {running && <LoaderCircle className="size-3.5 animate-spin" />}
            {t(copy ? 'transfer.copy' : 'transfer.move')}
          </button>
        )}
      </div>
    </dialog>
  );
}
