import type { MediaSummary } from './types.js';

/**
 * The keys of an alphabet-jump strip, in order. `other` holds every title
 * that does not start with A-Z once its leading article is stripped and its
 * accents folded. How a host shows it (a `#`, say) is its own: core writes no
 * viewer text (Tom, 2026-09-24).
 */
export const ALPHABET_INDEX = [
  'other',
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
] as const;
export type AlphabetIndexKey = (typeof ALPHABET_INDEX)[number];

/**
 * The words a title is ordered without, when leading: the server's list, set
 * by its administrator (Tom, 2026-12-22). `CatalogueShardCache.articles` has
 * it. `undefined` is no list known, and then no word is skipped. Search drops
 * the same words at the start of a query, so the two cannot disagree.
 */
export type TitleArticles = readonly string[] | undefined;

const COMBINING_MARKS = /\p{M}/gu;
const TITLE_COLLATOR = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
const ALPHABET_ORDER = new Map<AlphabetIndexKey, number>(ALPHABET_INDEX.map((key, index) => [key, index]));

/** Whether `word` is one of the articles, whole and without regard to case. */
export function isTitleArticle(word: string, articles: TitleArticles): boolean {
  const wanted = word.toLowerCase();
  return articles?.some((article) => article.toLowerCase() === wanted) ?? false;
}

/** The title less one leading article. A title that is only an article keeps it. */
export function indexedTitle(title: string, articles: TitleArticles): string {
  const trimmed = title.trim();
  const space = trimmed.search(/\s/);
  return space > 0 && isTitleArticle(trimmed.slice(0, space), articles) ? trimmed.slice(space).trimStart() : trimmed;
}

function foldedInitial(title: string, articles: TitleArticles): string {
  return indexedTitle(title, articles)
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .slice(0, 1)
    .toUpperCase();
}

export function alphabetIndexKey(title: string, articles: TitleArticles): AlphabetIndexKey {
  const initial = foldedInitial(title, articles);
  return /^[A-Z]$/.test(initial) ? initial as AlphabetIndexKey : 'other';
}

export function compareIndexedTitles(a: string, b: string, articles: TitleArticles): number {
  const bucket = (ALPHABET_ORDER.get(alphabetIndexKey(a, articles)) ?? 0) - (ALPHABET_ORDER.get(alphabetIndexKey(b, articles)) ?? 0);
  if (bucket !== 0) return bucket;

  const indexed = TITLE_COLLATOR.compare(indexedTitle(a, articles), indexedTitle(b, articles));
  return indexed !== 0 ? indexed : TITLE_COLLATOR.compare(a, b);
}

export function sortMediaByIndexedTitle(items: MediaSummary[], articles: TitleArticles): MediaSummary[] {
  return [...items].sort((a, b) => compareIndexedTitles(a.title, b.title, articles));
}

export function availableAlphabetKeys(items: MediaSummary[], articles: TitleArticles): Set<AlphabetIndexKey> {
  return new Set(items.map((item) => alphabetIndexKey(item.title, articles)));
}
