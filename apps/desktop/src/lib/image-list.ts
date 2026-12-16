import { useMemo } from 'react';
import { create } from 'zustand';
import { useAppStore } from '../stores/app-store';
import { ratingKey, useImageRatings } from '../stores/image-ratings';

export type ImageSort = 'nameAsc' | 'nameDesc' | 'ratingDesc' | 'ratingAsc';
const nameOrder = new Intl.Collator();
export const useImageList = create<{
  query: string;
  rating: number | null;
  sort: ImageSort;
  revealPath: string | null;
}>(() => ({
  query: '', rating: null, sort: 'nameAsc', revealPath: null,
}));

function fileName(path: string) {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

export function revealAfterPreview(path: string) {
  if (!useAppStore.getState().batchMode) revealImage(path);
}

export function revealImage(path: string) {
  if (!useAppStore.getState().imagePaths.includes(path)) return;

  // A rating change can move the image or exclude it from the current results.
  const { query, rating } = useImageList.getState();
  const score = useImageRatings.getState().ratings[ratingKey(path)] ?? 0;
  useImageList.setState({
    query: fileName(path).toLowerCase().includes(query.trim().toLowerCase()) ? query : '',
    rating: rating === score ? rating : null,
    revealPath: path,
  });
}

export function useVisibleImages() {
  const paths = useAppStore(s => s.imagePaths);
  const ratings = useImageRatings(s => s.ratings);
  const { query, rating, sort } = useImageList();
  const entries = useMemo(() => paths.map(path => ({
    path,
    name: fileName(path),
    score: ratings[ratingKey(path)] ?? 0,
  })), [paths, ratings]);
  return useMemo(() => {
    const needle = query.trim().toLowerCase();
    const visible = entries.filter(entry => (!needle || entry.name.toLowerCase().includes(needle)) &&
      (rating === null || entry.score === rating));
    visible.sort((a, b) => {
      if (sort === 'ratingDesc' || sort === 'ratingAsc') {
        const diff = sort === 'ratingDesc' ? b.score - a.score : a.score - b.score;
        if (diff) return diff;
      }
      return sort === 'nameDesc' ? nameOrder.compare(b.name, a.name) : nameOrder.compare(a.name, b.name);
    });
    return visible.map(entry => entry.path);
  }, [entries, query, rating, sort]);
}
