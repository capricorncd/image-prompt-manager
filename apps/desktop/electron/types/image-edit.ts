export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp';
export type ImageSaveMode = 'recoverable' | 'permanent';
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
  appliedSize: { width: number; height: number } | null;
  recipe: ImageRecipe | null;
  hasUnappliedDraft: boolean;
}
