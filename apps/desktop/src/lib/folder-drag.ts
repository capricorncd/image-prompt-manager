import type { PointerEvent as ReactPointerEvent } from 'react';

export interface FolderDrop {
  source: { dir: string } | { files: string[] };
  destination: string;
}

// Native WebView drop events expose OS file paths. Use pointer events for in-app drags.
export function beginFolderDrag(e: ReactPointerEvent<HTMLElement>, source: FolderDrop['source']) {
  if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest('button, input, textarea')) return;
  const { clientX, clientY, pointerId, currentTarget } = e;
  let target: HTMLElement | null = null;
  let active = false;
  function move(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    if (!active && Math.hypot(event.clientX - clientX, event.clientY - clientY) < 6) return;
    active = true;
    currentTarget.style.opacity = '0.5';
    target?.removeAttribute('data-drop');
    target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-folder]') ?? null;
    if (target) {
      target.dataset.drop = 'true';
      const pane = target.parentElement!;
      const rect = pane.getBoundingClientRect();
      if (event.clientY < rect.top + 28) pane.scrollTop -= 16;
      if (event.clientY > rect.bottom - 28) pane.scrollTop += 16;
    }
  }
  function cancel() {
    target?.removeAttribute('data-drop');
    currentTarget.style.opacity = '';
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', cancel);
  }
  function end(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    cancel();
    if (!active) return;
    const suppress = (click: MouseEvent) => { click.preventDefault(); click.stopImmediatePropagation(); };
    window.addEventListener('click', suppress, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', suppress, true), 0);
    const destination = target?.dataset.folder;
    if (destination) window.dispatchEvent(new CustomEvent<FolderDrop>('ipm-folder-drop', { detail: { source, destination } }));
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', cancel);
}
