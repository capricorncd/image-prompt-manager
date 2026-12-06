export interface Size {
  width: number;
  height: number;
}
export interface Crop extends Size {
  x: number;
  y: number;
}
export interface Orientation {
  turns: number;
  flipped: boolean;
}
export type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se';
export const presets = ['1:1', '16:9', '5:4', '7:5', '4:3', '5:3', '3:2'] as const;
export type Preset = (typeof presets)[number] | 'free';
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function orientedSize(size: Size, turns: number): Size {
  return turns % 2 ? { width: size.height, height: size.width } : size;
}

export function presetDimensions(preset: (typeof presets)[number], portrait: boolean): [number, number] {
  const [long, short] = preset.split(':').map(Number);
  return portrait ? [short, long] : [long, short];
}

export function cropRatio(preset: Preset, portrait: boolean): number | null {
  if (preset === 'free') return null;
  const [width, height] = presetDimensions(preset, portrait);
  return width / height;
}

export function largestCrop(size: Size, ratio: number | null): Crop {
  const width = ratio ? Math.min(size.width, size.height * ratio) : size.width;
  const height = ratio ? width / ratio : size.height;
  return { x: (size.width - width) / 2, y: (size.height - height) / 2, width, height };
}

export function pixelCrop(rect: Crop, size: Size): Crop {
  const x = clamp(Math.round(rect.x), 0, size.width - 1);
  const y = clamp(Math.round(rect.y), 0, size.height - 1);
  return {
    x,
    y,
    width: clamp(Math.round(rect.x + rect.width) - x, 1, size.width - x),
    height: clamp(Math.round(rect.y + rect.height) - y, 1, size.height - y),
  };
}

export function changeCrop(
  start: Crop,
  handle: Handle,
  dx: number,
  dy: number,
  size: Size,
  ratio: number | null
): Crop {
  if (handle === 'move')
    return {
      ...start,
      x: clamp(start.x + dx, 0, size.width - start.width),
      y: clamp(start.y + dy, 0, size.height - start.height),
    };
  const left = handle.endsWith('w'),
    top = handle.startsWith('n');
  const anchorX = left ? start.x + start.width : start.x;
  const anchorY = top ? start.y + start.height : start.y;
  const maxW = left ? anchorX : size.width - anchorX,
    maxH = top ? anchorY : size.height - anchorY;
  const wantedW = start.width + dx * (left ? -1 : 1),
    wantedH = start.height + dy * (top ? -1 : 1);
  let width = clamp(wantedW, 1, maxW),
    height = clamp(wantedH, 1, maxH);
  if (ratio) {
    // Project the pointer onto the aspect-ratio diagonal, keeping the opposite corner fixed.
    width = clamp(
      (wantedW + wantedH / ratio) / (1 + 1 / (ratio * ratio)),
      Math.max(1, ratio),
      Math.min(maxW, maxH * ratio)
    );
    height = width / ratio;
  }
  return { x: left ? anchorX - width : anchorX, y: top ? anchorY - height : anchorY, width, height };
}

export function rotateSelection(crop: Crop, size: Size): Crop {
  return { x: crop.y, y: size.width - crop.x - crop.width, width: crop.height, height: crop.width };
}

export function imageMatrix(
  size: Size,
  orientation: Orientation
): [number, number, number, number, number, number] {
  const { width: w, height: h } = size;
  const matrices = [
    [1, 0, 0, 1, 0, 0],
    [0, -1, 1, 0, 0, w],
    [-1, 0, 0, -1, w, h],
    [0, 1, -1, 0, h, 0],
  ];
  const [a, b, c, d, e, f] = matrices[orientation.turns];
  return orientation.flipped
    ? [-a, b, -c, d, orientedSize(size, orientation.turns).width - e, f]
    : [a, b, c, d, e, f];
}

export function drawEditedImage(image: HTMLImageElement, orientation: Orientation, rect: Crop) {
  const size = { width: image.naturalWidth, height: image.naturalHeight };
  const crop = pixelCrop(rect, orientedSize(size, orientation.turns));
  const output = document.createElement('canvas');
  output.width = crop.width;
  output.height = crop.height;
  const context = output.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  const [a, b, c, d, e, f] = imageMatrix(size, orientation);
  context.setTransform(a, b, c, d, e - crop.x, f - crop.y);
  context.drawImage(image, 0, 0);
  return output;
}
