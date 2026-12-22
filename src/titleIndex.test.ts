import { describe, expect, it } from 'vitest';
import { alphabetIndexKey, availableAlphabetKeys, compareIndexedTitles, indexedTitle, sortMediaByIndexedTitle } from './titleIndex.js';
import type { MediaSummary } from './types.js';

const ENGLISH = ['the', 'an', 'a'];

function item(id: string, title: string): MediaSummary {
  return { id, title, kind: 'movie', mediaIds: [] };
}

describe('title indexing', () => {
  it('strips leading English articles for indexing without altering the supplied title', () => {
    expect(indexedTitle('The Matrix', ENGLISH)).toBe('Matrix');
    expect(indexedTitle('A Clockwork Orange', ENGLISH)).toBe('Clockwork Orange');
    expect(indexedTitle('An American Werewolf in London', ENGLISH)).toBe('American Werewolf in London');
    expect(indexedTitle('Theatre of Blood', ENGLISH)).toBe('Theatre of Blood');
  });

  it('uses the normalised title for alphabet buckets', () => {
    expect(alphabetIndexKey('The X-Files', ENGLISH)).toBe('X');
    expect(alphabetIndexKey('A Beautiful Mind', ENGLISH)).toBe('B');
    expect(alphabetIndexKey('An Education', ENGLISH)).toBe('E');
    expect(alphabetIndexKey('The 100', ENGLISH)).toBe('other');
  });

  it('folds accented Latin initials into the alphabet', () => {
    expect(alphabetIndexKey('Été 85', ENGLISH)).toBe('E');
    expect(alphabetIndexKey('Ångström', ENGLISH)).toBe('A');
  });

  it('sorts by the same normalised title used by the alphabet index', () => {
    const sorted = sortMediaByIndexedTitle([
      item('1', 'The Matrix'),
      item('2', 'Alien'),
      item('3', 'A Clockwork Orange'),
      item('4', 'Blade Runner'),
      item('5', '2001: A Space Odyssey'),
    ], ENGLISH);

    expect(sorted.map((entry) => entry.title)).toEqual([
      '2001: A Space Odyssey',
      'Alien',
      'Blade Runner',
      'A Clockwork Orange',
      'The Matrix',
    ]);
    expect(compareIndexedTitles('The Matrix', 'Moon', ENGLISH)).toBeLessThan(0);
  });
});

describe('grouping and ordering titles for an alphabet index', () => {
  const entryFor = (title: string) => item(title, title);

  it('files a title under its first letter, ignoring a leading article', () => {
    expect(alphabetIndexKey('The Matrix', ENGLISH)).toBe('M');
    expect(alphabetIndexKey('a Clockwork Orange', ENGLISH)).toBe('C');
  });

  it('folds an accent so a viewer finds the title where they expect it', () => {
    expect(alphabetIndexKey('Amélie', ENGLISH)).toBe('A');
    expect(alphabetIndexKey('Ínsula', ENGLISH)).toBe('I');
  });

  it('files anything not starting with a letter under #', () => {
    expect(alphabetIndexKey('1917', ENGLISH)).toBe('other');
    expect(alphabetIndexKey('[REC]', ENGLISH)).toBe('other');
  });

  it('keeps a title that is nothing but an article rather than emptying it', () => {
    // "The" is a real title. Stripping it would leave nothing to file.
    expect(indexedTitle('The', ENGLISH)).toBe('The');
  });

  it('orders across buckets before ordering within one', () => {
    const sorted = sortMediaByIndexedTitle([entryFor('The Matrix'), entryFor('1917'), entryFor('Alien')], ENGLISH);
    expect(sorted.map((entry) => entry.title)).toEqual(['1917', 'Alien', 'The Matrix']);
  });

  it('breaks a tie on the indexed title using the full title', () => {
    // Two titles that index identically must still order deterministically,
    // or a list reshuffles between renders.
    expect(compareIndexedTitles('The Office', 'Office', ENGLISH)).not.toBe(0);
  });

  it('reports only the buckets a library actually has', () => {
    const keys = availableAlphabetKeys([entryFor('Alien'), entryFor('1917'), entryFor('Aliens')], ENGLISH);
    expect([...keys].sort()).toEqual(['A', 'other']);
  });
});

describe('the list of articles', () => {
  it('is the one given, not a fixed one', () => {
    expect(indexedTitle('Der Untergang', ['der', 'die'])).toBe('Untergang');
    expect(indexedTitle('The Matrix', ['der', 'die'])).toBe('The Matrix');
    expect(alphabetIndexKey('Der Untergang', ['der'])).toBe('U');
    const films = [item('1', 'Der Untergang'), item('2', 'The Matrix')];
    expect(sortMediaByIndexedTitle(films, ['der']).map(({ id }) => id)).toEqual(['2', '1']);
    expect(sortMediaByIndexedTitle(films, ['the']).map(({ id }) => id)).toEqual(['1', '2']);
    expect(availableAlphabetKeys(films, ['der'])).toEqual(new Set(['U', 'T']));
  });

  it('skips no words when there is none', () => {
    for (const none of [undefined, []]) {
      expect(indexedTitle(' The Matrix ', none)).toBe('The Matrix');
      expect(alphabetIndexKey('The Matrix', none)).toBe('T');
    }
  });

  it('drops an elided article, which ends in an apostrophe and needs no space after it', () => {
    const list = ['le', "l'", 'l\u2019', 'the'];
    expect(indexedTitle("L'Avventura", list)).toBe('Avventura');
    expect(alphabetIndexKey("L'Avventura", list)).toBe('A');
    expect(indexedTitle("L' Avventura", list)).toBe('Avventura');
    expect(indexedTitle('L\u2019Avventura', list)).toBe('Avventura');
    expect(indexedTitle("L'", list)).toBe("L'");
    // One only, whichever kind comes first.
    expect(indexedTitle("L'The Band", list)).toBe('The Band');
    expect(indexedTitle("The L'Avventura", list)).toBe("L'Avventura");
    // Without the apostrophe an entry is a whole word, and it matches as written.
    expect(indexedTitle('Lebanon', list)).toBe('Lebanon');
    expect(indexedTitle("L'Avventura", ['l', 'l\u2019'])).toBe("L'Avventura");
  });

  it('is matched as written, without folding accents', () => {
    expect(indexedTitle('\u00c0 bout de souffle', ['a'])).toBe('\u00c0 bout de souffle');
    expect(indexedTitle('\u00c0 bout de souffle', ['\u00e0'])).toBe('bout de souffle');
  });

  it('is matched as whole words, whatever the case of either, and never as a pattern', () => {
    expect(indexedTitle('THE  Matrix', ['The'])).toBe('Matrix');
    expect(indexedTitle('Theatre of Blood', ['the'])).toBe('Theatre of Blood');
    expect(indexedTitle('Then', ['the'])).toBe('Then');
    expect(indexedTitle('Bee Movie', ['.*', 'b.e'])).toBe('Bee Movie');
    expect(indexedTitle('The A Team', ['the', 'a'])).toBe('A Team');
  });
});
