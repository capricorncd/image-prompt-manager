import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { Check, Copy } from 'lucide-react';
import { t } from '../i18n';
import { cn } from '../lib/cn';

interface Props {
  label: string;
  value: string | number | null;
  onChange: (value: string) => void;
  id?: string;
  rows?: number;
  className?: string;
  type?: 'text' | 'number';
  min?: number;
  step?: number;
  title?: string;
  placeholder?: string;
}

export function MetadataField({ label, value, onChange, rows, className, id, ...attrs }: Props) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const control = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const [status, setStatus] = useState<'copied' | 'copyFailed' | null>(null);
  const copyLabel = t('meta.copy') + ' · ' + label;

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), 1800);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    const text = control.current?.value;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('copyFailed');
    }
  }

  const field = {
    id: fieldId,
    ref: (node: HTMLInputElement | HTMLTextAreaElement | null) => { control.current = node; },
    value: value ?? '',
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setStatus(null);
      onChange(event.currentTarget.value);
    },
    className: cn(
      'w-full rounded border border-zinc-600 bg-zinc-800/80 px-2 py-1.5 text-sm text-zinc-200 placeholder-zinc-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500/50',
      rows && 'resize-y', className
    ),
  };

  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-center justify-between gap-1">
        <label htmlFor={fieldId} className="text-xs font-medium text-zinc-500">{label}</label>
        <button
          type="button"
          title={copyLabel}
          aria-label={copyLabel}
          disabled={value == null || value === ''}
          onClick={copy}
          className="-my-1 grid size-6 shrink-0 place-items-center rounded text-zinc-400 enabled:cursor-pointer enabled:hover:bg-zinc-700 enabled:hover:text-zinc-100 focus-visible:outline-emerald-400 disabled:opacity-30"
        >
          {status === 'copied' ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
        </button>
      </div>
      {rows ? <textarea {...field} rows={rows} placeholder={attrs.placeholder} /> : <input type="text" {...field} {...attrs} />}
      {status && (
        <span role="status" className={status === 'copied' ? 'sr-only' : 'text-xs text-red-400'}>
          {t('meta.' + status)}
        </span>
      )}
    </div>
  );
}
