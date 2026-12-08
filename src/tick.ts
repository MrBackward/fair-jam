import type { Owner } from "./fair-order.ts";
import { plan as planStep, type Plan, type Reorder, type Snapshot, type Track } from "./rotation.ts";

export type Reading = Snapshot & {
  names: Record<Owner, string>;
  jam: boolean;
  // Null when the player state is unavailable.
  remainingMs: number | null;
};

export type Source = {
  readSnapshot(): Promise<Reading>;
  reorder(plan: Reorder): Promise<void>;
  remove(tracks: Track[]): Promise<void>;
};

// Swapping songs this close to the end can land after the player has already picked the next one.
export const QUIET_TAIL_MS = 10_000;

export type TickResult = { reading: Reading; plan: Plan | null };

export async function tick(source: Source, options: { dryRun: boolean }): Promise<TickResult> {
  const reading = await source.readSnapshot();
  if (reading.remainingMs !== null && reading.remainingMs < QUIET_TAIL_MS) return { reading, plan: null };
  const plan = planStep(reading);
  if (plan && !options.dryRun) {
    if (plan.kind === "remove") await source.remove(plan.tracks);
    else await source.reorder(plan);
  }
  return { reading, plan };
}
