import { desktop } from '../lib/desktop';
import { useEffect, useState } from 'react';
import { t } from '../i18n';

export function useFileActions() {
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function run(action: () => Promise<void>, success = '') {
    setNotice('');
    try {
      await action();
      setNotice(success);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  return {
    run,
    copyPath: (path: string) => run(() => desktop.copyPath(path), t('file.pathCopied')),
    notice: notice && (
      <div role="status" className="pointer-events-none fixed bottom-20 left-1/2 z-[70] max-w-[90vw] -translate-x-1/2 rounded-md border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white shadow-xl">
        {notice}
      </div>
    ),
  };
}
