import { desktop } from './desktop';
import type { ImageRecipe } from '../types/image-edit';
import { imageMatrix, orientedSize, pixelCrop, type Crop, type Size } from './image-crop';
import type { CollagePlan } from './collage-layout';
import { t } from '../i18n';

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
interface Photo {
  bitmap: ImageBitmap;
  crop: Crop;
  matrix: ReturnType<typeof imageMatrix>;
}
export interface CellEdit {
  turns: number;
  zoom: number;
  x: number;
  y: number;
  fit: 'auto' | 'contain' | 'cover';
}
export const initialCell: CellEdit = { turns: 0, zoom: 1, x: 0, y: 0, fit: 'auto' };
export interface CollageItem {
  edit: CellEdit;
  path: string;
  width: number;
  height: number;
  version: string;
  thumbnail: ImageBitmap;
}
const identity: Photo['matrix'] = [1, 0, 0, 1, 0, 0];

async function readPhoto(path: string) {
  try {
    const data = await desktop.readEditableImage(path);
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(data.bytes)], { type: data.mime }));
    const recipe: ImageRecipe | null = data.recipe;
    const size = orientedSize(bitmap, recipe?.turns ?? 0);
    const crop = recipe
      ? pixelCrop(recipe.crop, size)
      : { x: 0, y: 0, width: size.width, height: size.height };
    return {
      bitmap,
      crop,
      matrix: recipe ? imageMatrix(bitmap, recipe) : identity,
      version: JSON.stringify([data.revision, recipe]),
    };
  } catch (error) {
    throw new Error(
      t('collage.readFailed') + ' ' + (path.split(/[\\/]/).pop() ?? path) + ' · ' + String(error)
    );
  }
}

// Position is relative to the available travel, so edits carry across layouts and resolutions.
export function cellGeometry(size: Size, box: Crop, edit: CellEdit, square: boolean) {
  const rotated = orientedSize(size, edit.turns);
  const cover = edit.fit === 'auto' ? square : edit.fit === 'cover';
  const ratioX = box.width / rotated.width,
    ratioY = box.height / rotated.height;
  const scale = (cover ? Math.max(ratioX, ratioY) : Math.min(ratioX, ratioY)) * edit.zoom;
  return {
    scale,
    travelX: Math.max(box.width, rotated.width * scale - box.width) / 2,
    travelY: Math.max(box.height, rotated.height * scale - box.height) / 2,
  };
}

function drawPhoto(ctx: Context, photo: Photo, box: Crop, square: boolean, edit: CellEdit) {
  const src = photo.crop;
  const { scale, travelX, travelY } = cellGeometry(src, box, edit, square);
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.width, box.height);
  ctx.clip();
  ctx.translate(box.x + box.width / 2 + travelX * edit.x, box.y + box.height / 2 + travelY * edit.y);
  ctx.rotate((edit.turns * Math.PI) / 2);
  ctx.scale(scale, scale);
  ctx.translate(-src.x - src.width / 2, -src.y - src.height / 2);
  ctx.beginPath();
  ctx.rect(src.x, src.y, src.width, src.height);
  ctx.clip();
  ctx.transform(...photo.matrix);
  ctx.drawImage(photo.bitmap, 0, 0);
  ctx.restore();
}

export async function loadThumbnails(paths: string[], signal: AbortSignal, progress: (n: number) => void) {
  const items: CollageItem[] = [];
  const edge = Math.max(1, Math.min(768, Math.floor(Math.sqrt(8_000_000 / paths.length))));
  try {
    for (const path of paths) {
      signal.throwIfAborted();
      const photo = await readPhoto(path);
      try {
        signal.throwIfAborted();
        const { width, height } = photo.crop;
        const scale = Math.min(1, edge / Math.max(width, height));
        const tile = new OffscreenCanvas(
          Math.max(1, Math.round(width * scale)),
          Math.max(1, Math.round(height * scale))
        );
        const ctx = tile.getContext('2d');
        if (!ctx) throw new Error(t('collage.renderFailed'));
        drawPhoto(ctx, photo, { x: 0, y: 0, width: tile.width, height: tile.height }, false, initialCell);
        items.push({
          path,
          width,
          height,
          edit: initialCell,
          version: photo.version,
          thumbnail: tile.transferToImageBitmap(),
        });
      } finally {
        photo.bitmap.close();
      }
      progress(items.length);
    }
    return items;
  } catch (error) {
    for (const item of items) item.thumbnail.close();
    throw error;
  }
}

export function paintPreview(
  canvas: HTMLCanvasElement,
  items: CollageItem[],
  plan: CollagePlan,
  color: string
) {
  const scale = Math.min(1, 1400 / Math.max(plan.width, plan.height));
  canvas.width = Math.max(1, Math.round(plan.width * scale));
  canvas.height = Math.max(1, Math.round(plan.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('collage.renderFailed'));
  ctx.scale(canvas.width / plan.width, canvas.height / plan.height);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, plan.width, plan.height);
  for (const [i, item] of items.entries()) {
    // Use the original aspect ratio even when the thumbnail's dimensions were rounded.
    const matrix: Photo['matrix'] = [
      item.width / item.thumbnail.width,
      0,
      0,
      item.height / item.thumbnail.height,
      0,
      0,
    ];
    drawPhoto(
      ctx,
      { bitmap: item.thumbnail, matrix, crop: { x: 0, y: 0, width: item.width, height: item.height } },
      plan.boxes[i]!,
      plan.square,
      item.edit
    );
  }
}

export async function renderPng(items: CollageItem[], plan: CollagePlan, color: string) {
  const canvas = new OffscreenCanvas(plan.width, plan.height);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('collage.renderFailed'));
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, plan.width, plan.height);
    for (const [i, item] of items.entries()) {
      const photo = await readPhoto(item.path);
      try {
        if (item.version !== photo.version) throw new Error(t('collage.changed'));
        drawPhoto(ctx, photo, plan.boxes[i]!, plan.square, item.edit);
      } finally {
        photo.bitmap.close();
      }
    }
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    canvas.width = canvas.height = 1;
  }
}
