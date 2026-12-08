export type Owner = string;
export type Entry = { uid: string; owner: Owner };

export function fairOrder(upcoming: readonly Entry[], history: readonly Owner[]): Entry[] {
  const byOwner = new Map<Owner, Entry[]>();
  for (const entry of upcoming) {
    const list = byOwner.get(entry.owner);
    if (list) list.push(entry);
    else byOwner.set(entry.owner, [entry]);
  }

  const lastPlayed = new Map<Owner, number>();
  history.forEach((owner, i) => {
    if (!lastPlayed.has(owner)) lastPlayed.set(owner, i);
  });

  // Least recently played first; never-played owners lead, in order of first appearance.
  const rotation = [...byOwner.keys()].sort(
    (a, b) => (lastPlayed.get(b) ?? Infinity) - (lastPlayed.get(a) ?? Infinity),
  );

  const taken = new Map<Owner, number>();
  const result: Entry[] = [];
  let i = 0;
  while (rotation.length > 0) {
    const owner = rotation[i]!;
    const entries = byOwner.get(owner)!;
    const k = taken.get(owner) ?? 0;
    result.push(entries[k]!);
    taken.set(owner, k + 1);
    if (k + 1 === entries.length) rotation.splice(i, 1);
    else i++;
    i = rotation.length > 0 ? i % rotation.length : 0;
  }
  return result;
}
