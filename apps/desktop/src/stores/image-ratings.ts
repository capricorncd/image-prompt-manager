import { create } from 'zustand';

type Ratings = Record<string, number>;
const STORAGE_KEY = 'image-prompt-manager:ratings';
export const stars = [1, 2, 3, 4, 5] as const;

export function ratingKey(path: string) {
  const normalized = path.replace(/\\/g, '/');
  return /^(?:[a-z]:\/|\/\/)/i.test(normalized) ? normalized.toLowerCase() : normalized;
}

function loadRatings(): Ratings {
  try {
    const entries = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return Object.fromEntries(Object.entries(entries).filter(([, value]) =>
      typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5
    )) as Ratings;
  } catch {
    return {};
  }
}

export const useImageRatings = create<{ ratings: Ratings; saveFailed: boolean }>(() => ({
  ratings: loadRatings(), saveFailed: false,
}));

function saveRatings(ratings: Ratings) {
  let saveFailed = false;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ratings));
  } catch {
    saveFailed = true;
  }
  useImageRatings.setState({ ratings, saveFailed });
}

export function toggleRating(file: string, stars: number) {
  const ratings = { ...useImageRatings.getState().ratings };
  const key = ratingKey(file);
  if (ratings[key] === stars) delete ratings[key];
  else ratings[key] = stars;
  saveRatings(ratings);
}

type PathChange = { originalPath: string; newPath?: string };

export function updateRatingPaths(changes: PathChange[], keepSources = false) {
  const previous = useImageRatings.getState().ratings;
  if (!changes.some(({ originalPath, newPath }) =>
    previous[ratingKey(originalPath)] || (newPath && previous[ratingKey(newPath)])
  )) return;
  const next = { ...previous };
  if (!keepSources) for (const { originalPath } of changes) delete next[ratingKey(originalPath)];
  // Read from the original mapping so overlapping batch renames keep each image's rating.
  for (const { originalPath, newPath } of changes) {
    if (!newPath) continue;
    const value = previous[ratingKey(originalPath)];
    if (value) next[ratingKey(newPath)] = value;
    else delete next[ratingKey(newPath)];
  }
  saveRatings(next);
}

export function renameRatedFolder(from: string, to: string) {
  const prefix = ratingKey(from).replace(/\/+$/, '') + '/';
  const changes = Object.keys(useImageRatings.getState().ratings)
    .filter(key => key.startsWith(prefix))
    .map(originalPath => ({ originalPath, newPath: to + '/' + originalPath.slice(prefix.length) }));
  updateRatingPaths(changes);
}
