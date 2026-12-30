export function normalizeVi(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

export interface SearchableRepoItem {
  full_name: string;
  article?: unknown;
}

export function buildMorningFilteredList<T extends SearchableRepoItem>(params: {
  watchlist: T[];
  top10: T[];
  featured: T[];
  morningFive: T[];
  matches: (item: T) => boolean;
  hasActiveFilter: boolean;
  sortBy: string;
  sortFn: (a: T, b: T) => number;
}): T[] {
  const map = new Map<string, T>();
  for (const pool of [params.watchlist, params.top10, params.featured]) {
    for (const item of pool) {
      const key = item.full_name.toLowerCase();
      const prev = map.get(key);
      if (!prev || (!prev.article && item.article)) {
        map.set(key, item);
      }
    }
  }

  const base = Array.from(map.values()).filter(params.matches);

  // Only exclude the 5 Hero stories when browsing the unfiltered default editorial feed.
  // When any search/filter is active, search ALL repos including the 5 Hero stories.
  if (!params.hasActiveFilter && params.sortBy === 'editorial') {
    const morningSet = new Set(params.morningFive.map((m) => m.full_name.toLowerCase()));
    return base
      .filter((item) => !morningSet.has(item.full_name.toLowerCase()))
      .sort(params.sortFn);
  }

  return base.sort(params.sortFn);
}
