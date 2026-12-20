import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Check, ChevronDown, Copy, type LucideIcon } from 'lucide-react';
import { ActionMenu, type MenuTarget } from './ActionMenu';
import { t } from '../i18n';
import { cn } from '../lib/cn';

interface Props {
  label: string;
  actions?: ReactNode;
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
  choices?: { value: string; label: string; icon: LucideIcon }[];
}

export function MetadataField({ label, actions, value, onChange, rows, className, id, choices, ...attrs }: Props) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const control = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const [status, setStatus] = useState<'copied' | 'copyFailed' | null>(null);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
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

  function update(next: string) {
    setStatus(null);
    onChange(next);
  }

  const field = {
    id: fieldId,
    ref: (node: HTMLInputElement | HTMLTextAreaElement | null) => { control.current = node; },
    value: value ?? '',
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update(event.currentTarget.value),
    className: cn(
      'w-full rounded border border-zinc-600 bg-zinc-800/80 px-2 py-1.5 text-sm text-zinc-200 placeholder-zinc-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500/50',
      rows && 'resize-y', choices && 'pr-9', className
    ),
  };

  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-center justify-between gap-1">
        <label htmlFor={fieldId} className="mr-auto text-xs font-medium text-zinc-500">{label}</label>
        {actions}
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
      {choices ? (
        <div className="relative">
          <input
            {...field}
            {...attrs}
            type="text"
            autoComplete="off"
            onKeyDown={e => {
              if (e.key !== 'ArrowDown' || e.nativeEvent.isComposing) return;
              e.preventDefault();
              setMenu({ trigger: e.currentTarget, path: label });
            }}
          />
          <button
            type="button"
            aria-label={attrs.placeholder}
            title={attrs.placeholder}
            aria-haspopup="menu"
            aria-expanded={!!menu}
            className="absolute inset-y-0 right-0 grid w-9 place-items-center rounded-r text-zinc-400 hover:bg-zinc-700 hover:text-zinc-100 focus-visible:outline-emerald-400"
            onClick={e => setMenu(menu ? null : { trigger: e.currentTarget, path: label })}
          >
            <ChevronDown size={16} />
          </button>
          {menu && (
            <ActionMenu
              target={menu}
              onDismiss={setMenu}
              actions={choices.map(choice => ({
                label: choice.label,
                icon: choice.icon,
                onSelect: () => {
                  update(choice.value);
                  control.current?.focus({ preventScroll: true });
                },
              }))}
            />
          )}
        </div>
      ) : rows ? <textarea {...field} rows={rows} placeholder={attrs.placeholder} /> : <input type="text" {...field} {...attrs} />}
      {status && (
        <span role="status" className={status === 'copied' ? 'sr-only' : 'text-xs text-red-400'}>
          {t('meta.' + status)}
        </span>
      )}
    </div>
  );
}
