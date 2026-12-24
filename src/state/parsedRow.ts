import type { StorageLike } from './storage.js';

/** The object a row's text holds, or undefined for no row, broken text or anything else. */
export function parsedObject(raw: string | null): Record<string, unknown> | undefined {
  if (raw === null) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/** A row's parsed value, parsed again only when the stored text is different. */
export class ParsedRow<T> {
  private last?: { raw: string | null; value: T };

  constructor(private readonly storage: StorageLike, readonly key: string, private readonly parse: (raw: string | null) => T) {}

  read(): T {
    const raw = this.storage.getItem(this.key);
    if (this.last?.raw !== raw || !this.last) this.last = { raw, value: this.parse(raw) };
    return this.last.value;
  }
}
