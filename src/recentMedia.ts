import type { MediaSummary } from './types.js';

/**
 * Newest first by when each title was added, as the server's `-added` has it.
 * A server older than 0.98.0 does not say, and there it is by when the entry
 * last changed.
 */
export function newestCatalogueFirst(items: readonly MediaSummary[]): MediaSummary[] {
  return [...items].sort(compareNewestCatalogue);
}

export function compareNewestCatalogue(left: MediaSummary, right: MediaSummary): number {
  const timestamp = addedOrChanged(right) - addedOrChanged(left);
  if (timestamp !== 0) return timestamp;
  return left.title.localeCompare(right.title) || left.id.localeCompare(right.id);
}

function addedOrChanged(item: MediaSummary): number {
  return item.catalogueAddedNs ?? item.catalogueUpdatedNs ?? 0;
}
