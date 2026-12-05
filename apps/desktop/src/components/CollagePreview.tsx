import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { t } from '../i18n';
import { cellGeometry, paintPreview, type CellEdit, type CollageItem } from '../lib/collage-render';
import type { CollagePlan } from '../lib/collage-layout';

export type PreviewMode = 'sort' | 'adjust';
interface Props {
  items: CollageItem[];
  plan: CollagePlan;
  color: string;
  mode: PreviewMode;
  active: number;
  disabled: boolean;
  onError: (message: string) => void;
  onSelect: (index: number) => void;
  onMove: (from: number, to: number) => void;
  onEdit: (index: number, change: Partial<CellEdit>) => void;
}

export function CollagePreview({
  items,
  plan,
  color,
  mode,
  active,
  disabled,
  onError,
  onSelect,
  onMove,
  onEdit,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; from: number; x: number; y: number; start: CellEdit } | null>(null);
  const [target, setTarget] = useState(-1);

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    try {
      paintPreview(el, items, plan, color);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }, [items, plan, color, onError]);

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const el = event.currentTarget;
    const rect = el.getBoundingClientRect();
    const x = ((event.clientX - rect.left) * plan.width) / rect.width;
    const y = ((event.clientY - rect.top) * plan.height) / rect.height;
    return {
      x,
      y,
      index: plan.boxes.findIndex((b) => x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height),
    };
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId || disabled) return;
    const pos = point(event);
    if (mode === 'sort') {
      setTarget(pos.index);
      return;
    }
    const { travelX, travelY } = cellGeometry(items[d.from]!, plan.boxes[d.from]!, d.start, plan.square);
    onEdit(d.from, {
      x: Math.max(-1, Math.min(1, d.start.x + (pos.x - d.x) / travelX)),
      y: Math.max(-1, Math.min(1, d.start.y + (pos.y - d.y) / travelY)),
    });
  }

  function reset() {
    drag.current = null;
    setTarget(-1);
  }
  const outline = plan.boxes[mode === 'sort' && target >= 0 ? target : active];
  return (
    <div
      className="[container-type:size] flex h-full w-full items-center justify-center overflow-hidden"
      onPointerDown={(e) => {
        if (!disabled && e.button === 0 && e.isPrimary && e.target === e.currentTarget) onSelect(-1);
      }}
    >
      <div
        className="relative"
        style={{
          width: `min(100cqw, calc(100cqh * ${plan.width / plan.height}))`,
          aspectRatio: plan.width + '/' + plan.height,
        }}
      >
        <canvas
          ref={canvas}
          aria-label={
            mode === 'adjust' && items[active]
              ? `${t('collage.preview')} · ${items[active].path.split(/[\\/]/).pop()}`
              : t('collage.preview')
          }
          tabIndex={mode === 'adjust' && !disabled ? 0 : undefined}
          aria-keyshortcuts={mode === 'adjust' ? 'ArrowLeft ArrowRight' : undefined}
          onKeyDown={(e) => {
            if (disabled || mode !== 'adjust' || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
            e.preventDefault();
            const step = e.key === 'ArrowRight' ? 1 : -1;
            onSelect(Math.max(0, Math.min(items.length - 1, active + step)));
          }}
          title={t(mode === 'sort' ? 'collage.dragSort' : 'collage.dragPan')}
          className="absolute inset-0 block h-full w-full touch-none"
          style={{ cursor: disabled ? 'default' : mode === 'adjust' ? 'move' : 'grab' }}
          onPointerDown={(e) => {
            if (disabled || e.button !== 0 || !e.isPrimary) return;
            const pos = point(e);
            const item = items[pos.index];
            if (!item) {
              onSelect(-1);
              return;
            }
            drag.current = { id: e.pointerId, from: pos.index, x: pos.x, y: pos.y, start: item.edit };
            e.currentTarget.setPointerCapture(e.pointerId);
            onSelect(pos.index);
            setTarget(pos.index);
          }}
          onPointerMove={move}
          onPointerUp={(e) => {
            const d = drag.current;
            if (!d || d.id !== e.pointerId) return;
            const to = point(e).index;
            if (!disabled && mode === 'sort' && to >= 0) onMove(d.from, to);
            if (!disabled && mode === 'adjust') move(e);
            reset();
          }}
          onPointerCancel={reset}
          onLostPointerCapture={reset}
        />
        {outline && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute border-2 border-emerald-400"
            style={{
              left: (outline.x / plan.width) * 100 + '%',
              top: (outline.y / plan.height) * 100 + '%',
              width: (outline.width / plan.width) * 100 + '%',
              height: (outline.height / plan.height) * 100 + '%',
            }}
          />
        )}
      </div>
    </div>
  );
}
