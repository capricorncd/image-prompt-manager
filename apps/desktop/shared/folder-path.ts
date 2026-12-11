/** Rebase an open folder or file when a parent directory is renamed. */
export function pathAfterFolderRename(value: string, from: string, to: string): string {
  const normalize = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const prefix = normalize(from);
  const normalized = normalize(value);
  const windows = /^(?:[a-z]:\/|\/\/)/i.test(prefix);
  const source = windows ? prefix.toLowerCase() : prefix;
  const target = windows ? normalized.toLowerCase() : normalized;
  if (target === source) return to;
  return target.startsWith(source + '/') ? to + value.slice(prefix.length) : value;
}
