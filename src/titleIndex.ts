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

const ELIDED = /['\u2019]$/;

/**
 * `text`, trimmed, less one leading article, which may leave `''`. An article
 * is matched as written but for case, accents and all, as the server does. It
 * is a whole word, unless it ends in an apostrophe: "l'" is followed by its
 * noun with no space, so it matches the start of "L'Avventura".
 */
export function withoutLeadingArticle(text: string, articles: TitleArticles): string {
  const trimmed = text.trim();
  const article = articles?.find((candidate) => {
    const start = trimmed.slice(0, candidate.length);
    if (start.toLowerCase() !== candidate.toLowerCase()) return false;
    return ELIDED.test(candidate) || /^(\s|$)/.test(trimmed.slice(candidate.length));
  });
  return article === undefined ? trimmed : trimmed.slice(article.length).trimStart();
}

/** The title less one leading article. A title that is only an article keeps it. */
export function indexedTitle(title: string, articles: TitleArticles): string {
  return withoutLeadingArticle(title, articles) || title.trim();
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
