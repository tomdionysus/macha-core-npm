import type { MediaSegment } from '../api/CatalogueApi.js';

/**
 * Skipping intros, recaps, credits and previews, decided once for every
 * client (server 0.97.0's `CatalogueApi.segments`). Pure: core supplies
 * which segment the viewer is in and where a skip goes; the button, its
 * words and when to show it are the client's.
 */

/**
 * The segment the playhead is in, or undefined. A segment covers
 * `[start_ms, end_ms)`. Where two overlap, the one that ends later wins,
 * because skipping it also skips the other.
 */
export function activeSegment(segments: readonly MediaSegment[], positionMs: number): MediaSegment | undefined {
  let found: MediaSegment | undefined;
  for (const segment of segments) {
    if (positionMs < segment.start_ms || positionMs >= segment.end_ms) continue;
    if (!found || segment.end_ms > found.end_ms) found = segment;
  }
  return found;
}

/**
 * Where skipping a segment takes the viewer.
 *
 * - `seek`: to the segment's end, with `PlaybackCoordinator.seek`.
 * - `end`: the segment runs to the end of the title, as end credits usually
 *   do, so there is nothing left to seek to. The client does what it does
 *   when a title finishes (the next episode, or the end of play).
 *
 * `durationMs` is the title's, where known. Without it a skip is always a
 * seek, and a seek past the end finishes the title in the ordinary way.
 */
export type SegmentSkip = { kind: 'seek'; positionMs: number } | { kind: 'end' };

export function segmentSkip(segment: MediaSegment, durationMs?: number): SegmentSkip {
  if (durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0 && segment.end_ms >= durationMs) {
    return { kind: 'end' };
  }
  return { kind: 'seek', positionMs: segment.end_ms };
}
