export const IMAGE_DRAG_TYPE = 'application/x-ipm-images';

export interface TransferResult {
  completed: string[];
  conflicts: string[];
  errors: { file: string; message: string }[];
}
