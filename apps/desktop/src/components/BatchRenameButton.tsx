import { useRef, useState, type FormEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import { t } from '../i18n';

interface BatchRenameButtonProps {
  hasSelection: boolean;
  saving: boolean;
  onRename: (prefix: string) => Promise<void>;
}

export function BatchRenameButton({ hasSelection, saving, onRename }: BatchRenameButtonProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const prefixInput = useRef<HTMLInputElement>(null);
  const [prefix, setPrefix] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = prefix.trim();
    if (!name || !hasSelection || saving || running) return;
    setRunning(true);
    setError('');
    try {
      await onRename(name);
      dialog.current?.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      prefixInput.current?.focus();
    } finally {
      setRunning(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        disabled={!hasSelection || saving}
        title={hasSelection ? undefined : t('meta.selectBatchFirst')}
        className="text-xs font-medium text-emerald-400 hover:underline disabled:text-zinc-500 disabled:no-underline"
        onClick={() => {
          dialog.current?.showModal();
          prefixInput.current?.focus();
        }}
      >
        {t('meta.batchNaming')}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="batch-rename-title"
        onCancel={(e) => { if (running) e.preventDefault(); }}
        onClose={() => { setPrefix(''); setError(''); }}
        className="m-auto w-80 max-w-[90vw] rounded-lg border border-zinc-700 bg-zinc-900 p-4 text-zinc-200 shadow-xl backdrop:bg-black/60"
      >
        <form onSubmit={submit}>
          <h2 id="batch-rename-title" className="mb-3 text-sm font-medium">{t('meta.batchNaming')}</h2>
          <label htmlFor="batch-rename-prefix" className="mb-1 block text-xs text-zinc-400">
            {t('meta.batchFilenamePrefix')}
          </label>
          <input
            ref={prefixInput}
            id="batch-rename-prefix"
            type="text"
            autoComplete="off"
            value={prefix}
            readOnly={running}
            onChange={(e) => { setPrefix(e.target.value); setError(''); }}
            className="w-full rounded border border-zinc-600 bg-zinc-800 px-2 py-1.5 text-sm focus:border-emerald-500 focus:outline-none"
          />
          {error && <p role="alert" className="mt-2 break-words text-xs text-amber-300">{error}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              disabled={running}
              onClick={() => dialog.current?.close()}
              className="rounded px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
            >
              {t('grid.cancel')}
            </button>
            {(running || (hasSelection && prefix.trim())) && (
              <button
                type="submit"
                disabled={saving || running}
                aria-busy={running}
                className="inline-flex min-w-20 items-center justify-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs text-white hover:bg-emerald-500 disabled:opacity-75"
              >
                {running && <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />}
                {t('meta.executeRename')}
              </button>
            )}
          </div>
        </form>
      </dialog>
    </>
  );
}
