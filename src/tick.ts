import type { Owner } from "./fair-order.ts";
import { plan as planStep, type Plan, type Reorder, type Snapshot, type Track } from "./rotation.ts";

export type Reading = Snapshot & {
  names: Record<Owner, string>;
  jam: boolean;
  // Null when the player state is unavailable.
  remainingMs: number | null;
  // Changes whenever the queue does, whoever changed it.
  revision: string;
};

// Each write resends the client's whole queue, so it is refused when the queue is no longer at `revision`.
// They return whether the write was applied.
export type Source = {
  readSnapshot(): Promise<Reading>;
  reorder(plan: Reorder, revision: string): Promise<boolean>;
  remove(tracks: Track[], revision: string): Promise<boolean>;
};

// Swapping songs this close to the end can land after the player has already picked the next one.
export const QUIET_TAIL_MS = 10_000;

export type TickResult = {
  reading: Reading;
  plan: Plan | null;
  // A plan exists but the queue changed since the last tick, so nothing was written.
  held: boolean;
  // The write was refused because the queue changed between the read and the write.
  skipped: boolean;
};

// settledRevision is the previous tick's reading.revision, or null on the first tick.
export async function tick(
  source: Source,
  options: { dryRun: boolean; settledRevision: string | null },
): Promise<TickResult> {
  const reading = await source.readSnapshot();
  if (reading.remainingMs !== null && reading.remainingMs < QUIET_TAIL_MS) {
    return { reading, plan: null, held: false, skipped: false };
  }
  const plan = planStep(reading);
  if (!plan) return { reading, plan, held: false, skipped: false };
  if (reading.revision !== options.settledRevision) return { reading, plan, held: true, skipped: false };
  if (options.dryRun) return { reading, plan, held: false, skipped: false };
  const applied =
    plan.kind === "remove"
      ? await source.remove(plan.tracks, reading.revision)
      : await source.reorder(plan, reading.revision);
  return { reading, plan, held: false, skipped: !applied };
}
