import { fairOrder, type Owner } from "./fair-order.ts";

export type Track = { uid: string; uri: string; queued: boolean; owner: Owner };

// history: most recent first, current track first. upcoming: play order, queued entries before context entries.
export type Snapshot = { history: Owner[]; upcoming: Track[] };

// Mirrors reorderQueue(move, { before }): `move` lands directly before `before`.
export type Reorder = { move: Track[]; before: Track };

export function planReorder({ history, upcoming }: Snapshot): Reorder | null {
  const lastQueued = upcoming.findLastIndex((t) => t.queued);
  if (lastQueued < 0) return null;

  const byUid = new Map(upcoming.map((t) => [t.uid, t]));
  const desired = fairOrder(upcoming, history).map((e) => byUid.get(e.uid)!);

  // Context after the last queued entry is left alone. The anchor is queued, so
  // every context track moved in front of it becomes a queue entry.
  const last = desired.findLastIndex((t) => t.queued);
  const prefix = desired.slice(0, last + 1);
  if (prefix.every((t, i) => t.uid === upcoming[i]?.uid)) return null;

  return { move: prefix.slice(0, -1), before: prefix[prefix.length - 1]! };
}
