import { withoutLeadingArticle, type TitleArticles } from './titleIndex.js';

/**
 * The fewest characters of real search terms worth sending. Two, from the web
 * client's own threshold, so one letter does not return half the library. A
 * choice, not a measurement.
 */
export const MIN_SEARCH_TERM_LENGTH = 2;

/**
 * The words of a query that a search keys on: the query without a leading
 * article, matched as title ordering matches it (`withoutLeadingArticle`).
 * With no list of articles it is searched as typed. Whitespace is collapsed
 * and trimmed, and `''` means nothing is left to search for.
 *
 * Tom's ruling, 2026-10-04, narrowing the one of 2026-09-24: those words are
 * dropped only at the start of the query, never after it. With the English
 * articles, "the matrix"
 * searches for "matrix", "a man called" for "man called", and "the" for
 * nothing, while "Plan A" and "Return of the King" are searched as typed.
 * One word is dropped, as title ordering drops one.
 *
 * A word ends at whitespace, so "a-team" and "the," stay as typed. An elided
 * article is dropped too: "l'avventura" searches for "avventura", which the
 * server finds, since it matches within a title.
 */
export function searchTerms(query: string, articles: TitleArticles): string {
  return withoutLeadingArticle(query, articles).replace(/\s+/g, ' ');
}

/** Whether a query leaves enough to search for. A client asks this before searching at all. */
export function isSearchable(query: string, articles: TitleArticles): boolean {
  return searchTerms(query, articles).length >= MIN_SEARCH_TERM_LENGTH;
}
