import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../lib/cn';

export interface MenuTarget {
  trigger: HTMLElement;
  path: string;
  point?: { x: number; y: number };
}

interface MenuAction {
  label: string;
  icon: LucideIcon;
  danger?: boolean;
  onSelect: () => void;
}

interface Props {
  target: MenuTarget;
  actions: MenuAction[];
  onDismiss: (value: null) => void;
}

export function ActionMenu({ target, actions, onDismiss }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const { trigger, point } = target;

  useLayoutEffect(() => {
    const menu = ref.current!;
    const rect = trigger.getBoundingClientRect();
    const x = point?.x ?? rect.left;
    const y = point?.y ?? rect.bottom + 4;
    const above = (point?.y ?? rect.top - 4) - menu.offsetHeight;
    menu.style.left = Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 4)) + 'px';
    menu.style.top = Math.max(4, y + menu.offsetHeight > window.innerHeight - 4 ? above : y) + 'px';
    menu.querySelector('button')?.focus({ preventScroll: true });

    const close = () => onDismiss(null);
    function onScroll(e: Event) {
      // A scroll that revealed the button can be delivered after the menu opens.
      if (!point && e.target instanceof Element && e.target.contains(trigger)) {
        const current = trigger.getBoundingClientRect();
        if (current.top === rect.top && current.left === rect.left) return;
      }
      close();
    }
    function outside(e: PointerEvent) {
      if (e.target instanceof Node && !menu.contains(e.target) && (point || !trigger.contains(e.target))) close();
    }
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [trigger, point, onDismiss]);

  function dismiss() {
    onDismiss(null);
    trigger.focus({ preventScroll: true });
  }

  return createPortal(
    <div ref={ref} role="menu" aria-label={target.path} onContextMenu={e => e.preventDefault()}
      className="fixed z-[60] min-w-40 rounded-lg border border-zinc-700 bg-zinc-900 p-1 text-sm text-zinc-200 shadow-xl"
      onKeyDown={e => {
        if (e.key === 'Tab' || e.key === 'Escape') {
          if (e.key === 'Escape') e.preventDefault();
          dismiss();
          return;
        }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = Array.from(e.currentTarget.querySelectorAll('button'));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
      }}>
      {actions.map(({ icon: Icon, label, danger, onSelect }) => (
        <button key={label} role="menuitem" type="button" tabIndex={-1}
          className={cn('flex w-full cursor-pointer items-center gap-2.5 rounded px-3 py-2 text-left outline-none',
            danger ? 'text-red-400 hover:bg-red-950 focus-visible:bg-red-950' : 'hover:bg-zinc-700 focus-visible:bg-zinc-700')}
          onClick={() => { dismiss(); onSelect(); }}>
          <Icon size={16} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>,
    document.body
  );
}
