import { fairOrder, type Owner } from "./fair-order.ts";

// Cannot be a Spotify username, so it never collides with a Jam member.
export const BASE: Owner = "(base)";

export type Track = { uid: string; uri: string; queued: boolean; owner: Owner };

// history: most recent first, current track first. upcoming: play order, queued entries before context entries.
export type Snapshot = { history: Owner[]; upcoming: Track[] };

// "reorder" mirrors reorderQueue(move, { before }): `move` lands directly before `before`.
// "remove" lists pulled base entries that repeat a person's pick. One step per tick, because every
// mutation resends the client's whole queue and a second one in a row can undo the first.
export type Reorder = { kind: "reorder"; move: Track[]; before: Track };
export type Plan = { kind: "remove"; tracks: Track[] } | Reorder;

export function plan({ history, upcoming }: Snapshot): Plan | null {
  const picked = new Set(upcoming.filter((t) => t.owner !== BASE).map((t) => t.uri));
  const repeats = upcoming.filter((t) => t.owner === BASE && picked.has(t.uri));

  const pulled = repeats.filter((t) => t.queued);
  if (pulled.length > 0) return { kind: "remove", tracks: pulled };

  // A repeat still in the context is left where it is, so it is never pulled into the queue.
  const left = new Set(repeats.map((t) => t.uid));
  const candidates = upcoming.filter((t) => !left.has(t.uid));

  const lastQueued = candidates.findLastIndex((t) => t.queued);
  if (lastQueued < 0) return null;

  const byUid = new Map(candidates.map((t) => [t.uid, t]));
  const desired = fairOrder(candidates, history).map((e) => byUid.get(e.uid)!);

  // Context after the last queued entry is left alone. The anchor is queued, so
  // every context track moved in front of it becomes a queue entry.
  const last = desired.findLastIndex((t) => t.queued);
  const prefix = desired.slice(0, last + 1);
  if (prefix.every((t, i) => t.uid === candidates[i]?.uid)) return null;

  return { kind: "reorder", move: prefix.slice(0, -1), before: prefix[prefix.length - 1]! };
}
