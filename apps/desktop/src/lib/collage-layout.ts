import type { Size, Crop } from './image-crop';

export const layouts = ['horizontal', 'vertical', 'grid4', 'grid9', 'auto'] as const;
export type Layout = (typeof layouts)[number];
export interface CollagePlan extends Size {
  boxes: Crop[];
  square: boolean;
}

export function available(layout: Layout, count: number) {
  return (layout !== 'grid4' || count <= 4) && (layout !== 'grid9' || count <= 9);
}

const maxSide = 16384;
const maxPixels = 48_000_000;

export function planCollage(images: Size[], layout: Layout, gap: number): CollagePlan | null {
  if (!images.length || !available(layout, images.length) || !Number.isSafeInteger(gap) || gap < 0)
    return null;
  const square = layout !== 'horizontal' && layout !== 'vertical';
  const columns = layout === 'grid4' ? 2 : layout === 'grid9' ? 3 : Math.ceil(Math.sqrt(images.length));
  const rows = layout === 'auto' ? Math.ceil(images.length / columns) : columns;
  const base = images.reduce(
    (largest, img) =>
      Math.max(
        largest,
        square ? Math.min(img.width, img.height) : layout === 'horizontal' ? img.height : img.width
      ),
    1
  );

  function arrange(edge: number): CollagePlan {
    if (square) {
      return {
        square,
        width: columns * edge + (columns - 1) * gap,
        height: rows * edge + (rows - 1) * gap,
        boxes: images.map((_, i) => ({
          x: (i % columns) * (edge + gap),
          y: Math.floor(i / columns) * (edge + gap),
          width: edge,
          height: edge,
        })),
      };
    }
    const horizontal = layout === 'horizontal';
    let offset = 0;
    const boxes = images.map((img) => {
      const width = horizontal ? Math.max(1, Math.round((edge * img.width) / img.height)) : edge;
      const height = horizontal ? edge : Math.max(1, Math.round((edge * img.height) / img.width));
      const box = { x: horizontal ? offset : 0, y: horizontal ? 0 : offset, width, height };
      offset += (horizontal ? width : height) + gap;
      return box;
    });
    const length = offset - gap;
    return { square, boxes, width: horizontal ? length : edge, height: horizontal ? edge : length };
  }

  const fits = (plan: Size) =>
    plan.width <= maxSide && plan.height <= maxSide && plan.width * plan.height <= maxPixels;
  const full = arrange(base);
  if (fits(full)) return full;
  let low = 1,
    high = base - 1;
  let best: CollagePlan | null = null;
  while (low <= high) {
    const edge = Math.floor((low + high) / 2);
    const candidate = arrange(edge);
    if (fits(candidate)) {
      best = candidate;
      low = edge + 1;
    } else {
      high = edge - 1;
    }
  }
  return best;
}
