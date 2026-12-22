import { describe, expect, it } from 'vitest';
import { isSearchable, MIN_SEARCH_TERM_LENGTH, searchTerms } from './searchTerms.js';
import { indexedTitle } from './titleIndex.js';

const ENGLISH = ['the', 'an', 'a'];

describe('searchTerms', () => {
  it('drops a word titles are ordered without at the start of the query', () => {
    expect(searchTerms('the matrix', ENGLISH)).toBe('matrix');
    expect(searchTerms('a man called', ENGLISH)).toBe('man called');
    expect(searchTerms('An American in Paris', ENGLISH)).toBe('American in Paris');
  });

  it('keeps those words anywhere after the start', () => {
    expect(searchTerms('Plan A', ENGLISH)).toBe('Plan A');
    expect(searchTerms('Return of THE King', ENGLISH)).toBe('Return of THE King');
    expect(searchTerms('the Lord of the Rings', ENGLISH)).toBe('Lord of the Rings');
  });

  it('drops one leading word, as title ordering does', () => {
    expect(searchTerms('the', ENGLISH)).toBe('');
    expect(searchTerms('  A  the an ', ENGLISH)).toBe('the an');
  });

  it('matches whole words only, and collapses the whitespace', () => {
    expect(searchTerms('  theatre   anatomy  ', ENGLISH)).toBe('theatre anatomy');
    expect(searchTerms('a-team', ENGLISH)).toBe('a-team');
  });

  it('ignores exactly the words title ordering ignores', () => {
    // One list behind both, so they cannot disagree.
    for (const word of ['the', 'an', 'a']) {
      expect(indexedTitle(`${word} Zed`, ENGLISH)).toBe('Zed');
      expect(searchTerms(`${word} Zed`, ENGLISH)).toBe('Zed');
    }
  });
});

describe('the list of articles', () => {
  it('is the one given, and none means the query as typed', () => {
    expect(searchTerms('Der Untergang', ['Der'])).toBe('Untergang');
    expect(searchTerms('the matrix', ['der'])).toBe('the matrix');
    expect(searchTerms('the  matrix', undefined)).toBe('the matrix');
    // The server matches "avventura" within "L'Avventura", so nothing is lost.
    expect(searchTerms(" L'Avventura  1960", ["l'"])).toBe('Avventura 1960');
    expect(searchTerms("l'", ["l'"])).toBe('');
    expect(isSearchable('the', [])).toBe(true);
    expect(isSearchable('der', ['der'])).toBe(false);
  });
});

describe('isSearchable', () => {
  it('counts only what remains after the ignored words', () => {
    expect(MIN_SEARCH_TERM_LENGTH).toBe(2);
    expect(isSearchable('the', ENGLISH)).toBe(false);
    expect(isSearchable('the x', ENGLISH)).toBe(false);
    expect(isSearchable('the xy', ENGLISH)).toBe(true);
    expect(isSearchable('  ', ENGLISH)).toBe(false);
  });
});
