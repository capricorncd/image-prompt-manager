export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp';
export interface ImageRecipe {
  turns: number;
  flipped: boolean;
  portrait: boolean;
  preset: string;
  crop: { x: number; y: number; width: number; height: number };
}
export interface EditableImage {
  bytes: Uint8Array;
  mime: string;
  editable: boolean;
  revision: string;
  recipe: ImageRecipe | null;
}
