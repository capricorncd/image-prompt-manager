export function numberedImageStem(prefix: string, index: number): string {
  return `${prefix}[_${String(index + 1).padStart(4, '0')}]`;
}
