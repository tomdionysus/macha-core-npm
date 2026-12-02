import { describe, expect, it } from 'vitest';
import type { MediaSegment } from '../api/CatalogueApi.js';
import { activeSegment, segmentSkip } from './mediaSegments.js';

const segment = (kind: string, start_ms: number, end_ms: number): MediaSegment => ({ kind, start_ms, end_ms, source: 'chapter' });

describe('activeSegment', () => {
  const intro = segment('intro', 10_000, 70_000);
  const credits = segment('credits', 2_500_000, 2_600_000);

  it('finds the segment the playhead is in, start included and end excluded', () => {
    expect(activeSegment([intro, credits], 10_000)).toBe(intro);
    expect(activeSegment([intro, credits], 69_999)).toBe(intro);
    expect(activeSegment([intro, credits], 70_000)).toBeUndefined();
    expect(activeSegment([intro, credits], 9_999)).toBeUndefined();
    expect(activeSegment([], 10_000)).toBeUndefined();
  });

  it('prefers the overlapping segment that ends later, since skipping it skips both', () => {
    const recap = segment('recap', 0, 40_000);
    expect(activeSegment([recap, intro], 20_000)).toBe(intro);
    expect(activeSegment([intro, recap], 20_000)).toBe(intro);
  });
});

describe('segmentSkip', () => {
  it('seeks to the end of a segment inside the title', () => {
    expect(segmentSkip(segment('intro', 10_000, 70_000), 2_600_000)).toEqual({ kind: 'seek', positionMs: 70_000 });
  });

  it('ends the title when the segment runs to its end', () => {
    expect(segmentSkip(segment('credits', 2_500_000, 2_600_000), 2_600_000)).toEqual({ kind: 'end' });
    expect(segmentSkip(segment('credits', 2_500_000, 2_600_500), 2_600_000)).toEqual({ kind: 'end' });
  });

  it('seeks when the duration is not known', () => {
    expect(segmentSkip(segment('credits', 2_500_000, 2_600_000))).toEqual({ kind: 'seek', positionMs: 2_600_000 });
    expect(segmentSkip(segment('credits', 2_500_000, 2_600_000), 0)).toEqual({ kind: 'seek', positionMs: 2_600_000 });
  });
});
