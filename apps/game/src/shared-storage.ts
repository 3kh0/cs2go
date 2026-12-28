const text = (item: unknown) => JSON.stringify(item);

export function without<T>(list: readonly T[], taken: readonly T[]): T[] {
  const counts = new Map<string, number>();
  for (const item of taken) counts.set(text(item), (counts.get(text(item)) ?? 0) + 1);
  return list.filter((item) => {
    const left = counts.get(text(item));
    if (left) counts.set(text(item), left - 1);
    return !left;
  });
}

export class SharedList<T> {
  private items: T[] = [];
  private saved: string | null = null;
  private key: string;
  private parse: (text: string | null) => T[];
  private newestFirst: boolean;

  constructor(key: string, parse: (text: string | null) => T[], newestFirst: boolean) {
    this.key = key;
    this.parse = parse;
    this.newestFirst = newestFirst;
  }
  read(): T[] {
    let now: string | null;
    try {
      now = localStorage.getItem(this.key);
    } catch {
      return this.items;
    }
    if (now === this.saved) return this.items;
    const before = this.parse(this.saved);
    const stored = this.parse(now);
    const added = without(without(this.items, before), without(stored, before));
    const known = new Map<string, T[]>();
    for (const item of this.items) known.set(text(item), [...(known.get(text(item)) ?? []), item]);
    const kept = without(stored, without(before, this.items)).map(
      (item) => known.get(text(item))?.shift() ?? item,
    );
    this.items = this.newestFirst ? [...added, ...kept] : [...kept, ...added];
    this.saved = now;
    return this.items;
  }
  write(items: T[]) {
    this.items = items;
    try {
      const next = text(items);
      localStorage.setItem(this.key, next);
      this.saved = next;
      return true;
    } catch {
      return false;
    }
  }
}

export function saveEntry<T extends object, K extends keyof T>(
  key: string,
  read: () => T,
  entry: K,
  value: T[K],
) {
  try {
    const stored = read();
    stored[entry] = value;
    localStorage.setItem(key, JSON.stringify(stored));
  } catch {
    /* The choice lasts for this session. */
  }
}
