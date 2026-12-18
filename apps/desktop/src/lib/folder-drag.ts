import type { PointerEvent as ReactPointerEvent } from 'react';

type Position = 'before' | 'after';
export interface FolderDrop {
  source: { dir: string } | { files: string[] };
  destination: string;
  position?: Position;
}

export function reorderFolders(dirs: string[], from: string, to: string, position: Position) {
  const start = dirs.indexOf(from);
  const target = dirs.indexOf(to);
  if (start < 0 || target < 0 || start === target) return dirs;
  const slot = target + Number(position === 'after');
  const index = slot > start ? slot - 1 : slot;
  if (index === start) return dirs;
  const next = dirs.slice();
  next.splice(start, 1);
  next.splice(index, 0, from);
  return next;
}

// Compare against row centers so gaps, padding and the space after the last row all work.
function insertionAt(pane: HTMLElement, y: number) {
  const rows = pane.children;
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const { top, height } = rows[mid].getBoundingClientRect();
    if (y < top + height / 2) hi = mid;
    else lo = mid + 1;
  }
  const last = lo === rows.length;
  const row = rows.item(last ? lo - 1 : lo) as HTMLElement | null;
  const position: Position = last ? 'after' : 'before';
  return { row, position };
}

function folderPreview(row: HTMLElement) {
  const preview = row.cloneNode(true) as HTMLElement;
  preview.removeAttribute('data-folder');
  preview.removeAttribute('aria-current');
  preview.removeAttribute('title');
  preview.querySelector('button')?.remove();
  preview.inert = true;
  preview.classList.add('folder-preview');
  preview.style.width = row.getBoundingClientRect().width + 'px';
  document.body.append(preview);
  return preview;
}

// WebView owns native drops from the OS. Internal drags use pointer capture.
export function beginFolderDrag(e: ReactPointerEvent<HTMLElement>, source: FolderDrop['source']) {
  if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest('button, input, textarea')) return;
  const { clientX, clientY, pointerId, currentTarget } = e;
  const pane = document.querySelector<HTMLElement>('[data-folder-list]');
  if (!pane) return;
  const controller = new AbortController();
  const options = { signal: controller.signal, capture: true };
  let active = false;
  let preview: HTMLElement | null = null;
  let target: HTMLElement | null = null;
  let position: Position | undefined;
  let x = clientX, y = clientY, frame = 0, speed = 0;

  function mark(row: HTMLElement | null, edge?: Position) {
    if (row === target && edge === position) return;
    target?.removeAttribute('data-drop');
    target?.removeAttribute('data-insert');
    target = row;
    position = edge;
    if (!row) return;
    if (edge) row.dataset.insert = edge;
    else row.dataset.drop = 'true';
  }

  function update() {
    const hit = document.elementFromPoint(x, y);
    speed = 0;
    if (!pane?.contains(hit)) return mark(null);
    const bounds = pane.getBoundingClientRect();
    const edge = Math.min(36, bounds.height / 3);
    const distance = Math.max(0, y - bounds.bottom + edge) - Math.max(0, bounds.top + edge - y);
    speed = Math.round(distance * 0.35);
    if (speed && !frame) frame = requestAnimationFrame(scroll);

    if ('files' in source) {
      const row = hit?.closest<HTMLElement>('[data-folder]');
      return mark(row && !row.hasAttribute('aria-current') ? row : null);
    }
    const slot = insertionAt(pane, y);
    mark(slot.row, slot.position);
  }

  function scroll() {
    frame = 0;
    if (!speed || !pane) return;
    const before = pane.scrollTop;
    pane.scrollTop += speed;
    if (pane.scrollTop !== before) update();
  }

  function move(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    x = event.clientX;
    y = event.clientY;
    if (!active) {
      if (Math.hypot(x - clientX, y - clientY) < 6) return;
      if (!currentTarget.isConnected || !(event.buttons & 1)) return cancel();
      active = true;
      currentTarget.setPointerCapture(pointerId);
      if ('dir' in source) preview = folderPreview(currentTarget);
      currentTarget.dataset.dragging = 'true';
      document.body.classList.add('folder-dragging');
    }
    if (preview) preview.style.transform = 'translate3d(' + (x + 12) + 'px,' + (y + 10) + 'px,0)';
    update();
  }

  function cancel() {
    controller.abort();
    cancelAnimationFrame(frame);
    mark(null);
    preview?.remove();
    delete currentTarget.dataset.dragging;
    document.body.classList.remove('folder-dragging');
    if (active) {
      // A cancelled drag can still emit a click on pointerup. Never swallow the next gesture.
      const clicks = new AbortController();
      const once = { capture: true, signal: clicks.signal };
      window.addEventListener('click', click => {
        if (click.detail) {
          click.preventDefault();
          click.stopImmediatePropagation();
        }
        clicks.abort();
      }, once);
      window.addEventListener('pointerdown', () => clicks.abort(), once);
    }
    if (currentTarget.hasPointerCapture(pointerId)) currentTarget.releasePointerCapture(pointerId);
  }

  function end(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    if (!active) return cancel();
    x = event.clientX;
    y = event.clientY;
    update();
    const destination = target?.dataset.folder;
    const detail = destination && { source, destination, position };
    cancel();
    if (detail) window.dispatchEvent(new CustomEvent<FolderDrop>('ipm-folder-drop', { detail }));
  }

  window.addEventListener('pointermove', move, options);
  window.addEventListener('pointerup', end, options);
  window.addEventListener('pointercancel', event => { if (event.pointerId === pointerId) cancel(); }, options);
  currentTarget.addEventListener('lostpointercapture', event => {
    if (event.target === currentTarget && event instanceof PointerEvent && event.pointerId === pointerId) cancel();
  }, options);
  window.addEventListener('keydown', event => { if (event.key === 'Escape') cancel(); }, options);
  window.addEventListener('blur', cancel, options);
}
