import { expect, test } from "bun:test";
import type { Owner } from "./fair-order.ts";
import { BASE, plan, type Reorder, type Track } from "./rotation.ts";
import { mulberry32 } from "./test-support.ts";
import { tick, type Reading, type Source } from "./tick.ts";

// Follows Spotify's reorderQueue: a no-op when the anchor is gone or among the items,
// and moved items become queue entries when the anchor is one.
class FakeJam implements Source {
  nextId = 0;
  beforeReorder: (() => void) | null = null;
  constructor(public history: Owner[], public upcoming: Track[]) {
    this.nextId = upcoming.length;
  }

  async readSnapshot(): Promise<Reading> {
    return {
      history: [...this.history],
      upcoming: this.upcoming.map((t) => ({ ...t })),
      names: {},
      jam: true,
      remainingMs: null,
    };
  }

  async remove(tracks: Track[]) {
    const gone = new Set(tracks.map((t) => t.uid));
    this.upcoming = this.upcoming.filter((t) => !gone.has(t.uid));
  }

  async reorder({ move, before }: Reorder) {
    this.beforeReorder?.();
    const anchor = this.upcoming.find((t) => t.uid === before.uid);
    if (!anchor) return;
    const items = move.flatMap((m) => this.upcoming.filter((t) => t.uid === m.uid));
    if (items.some((t) => t.uid === anchor.uid)) return;
    const ids = new Set(items.map((t) => t.uid));
    const rest = this.upcoming.filter((t) => !ids.has(t.uid));
    if (anchor.queued) for (const t of items) t.queued = true;
    rest.splice(rest.indexOf(anchor), 0, ...items);
    this.upcoming = rest;
  }

  advance() {
    const played = this.upcoming.shift();
    if (played) this.history.unshift(played.owner);
  }

  guestAdds(owner: Owner) {
    const id = this.nextId++;
    const at = this.upcoming.filter((t) => t.queued).length;
    this.upcoming.splice(at, 0, { uid: `t${id}`, uri: `spotify:track:${id}`, queued: true, owner });
  }
}

function randomJam(rand: () => number) {
  const pick = (n: number) => Math.floor(rand() * n);
  const guests = ["g1", "g2", "g3"].slice(0, 1 + pick(3));
  const people = ["host", ...guests];
  const history = Array.from({ length: pick(8) }, () => people[pick(people.length)]!);
  const queued = Array.from({ length: pick(7) }, () => (rand() < 0.25 ? BASE : people[pick(people.length)]!));
  const context = Array.from({ length: pick(8) }, () => BASE);
  const entries = [...queued.map((o) => [o, true] as const), ...context.map((o) => [o, false] as const)];
  // Some base tracks, pulled or not, repeat a person's pick.
  const picks = entries.flatMap(([owner], i) => (owner === BASE ? [] : [i]));
  const upcoming = entries.map(([owner, isQueued], i): Track => {
    const repeats = owner === BASE && picks.length > 0 && rand() < 0.4;
    const uri = repeats ? `spotify:track:${picks[pick(picks.length)]}` : `spotify:track:${i}`;
    return { uid: `t${i}`, uri, queued: isQueued, owner };
  });
  return { jam: new FakeJam(history, upcoming), people };
}

const plans = (jam: FakeJam) => plan({ history: jam.history, upcoming: jam.upcoming });

// Ticks until there is nothing left to plan. A remove step comes first, then at most one reorder.
async function settle(jam: FakeJam) {
  for (let ticks = 0; ticks < 4; ticks++) {
    if ((await tick(jam, { dryRun: false })).plan === null) return;
  }
  throw new Error("the queue did not settle");
}

const personUris = (jam: FakeJam) => new Set(jam.upcoming.filter((t) => t.owner !== BASE).map((t) => t.uri));

test("settles with each song once and every person's pick kept, across random queues", async () => {
  const rand = mulberry32(7);
  let dropped = 0;
  for (let i = 0; i < 400; i++) {
    const { jam } = randomJam(rand);
    const picks = jam.upcoming.filter((t) => t.owner !== BASE).map((t) => t.uid);
    const before = jam.upcoming.length;
    await settle(jam);
    const uids = new Set(jam.upcoming.map((t) => t.uid));
    for (const uid of picks) expect(uids.has(uid)).toBe(true);
    const wanted = personUris(jam);
    for (const t of jam.upcoming) if (t.owner === BASE && t.queued) expect(wanted.has(t.uri)).toBe(false);
    dropped += before - jam.upcoming.length;
    const settled = jam.upcoming.map((t) => t.uid);
    await tick(jam, { dryRun: false });
    expect(jam.upcoming.map((t) => t.uid)).toEqual(settled);
  }
  expect(dropped).toBeGreaterThan(0);
});

test("a dry run changes nothing", async () => {
  const { jam } = randomJam(mulberry32(3));
  const snapshot = JSON.stringify(jam.upcoming);
  await tick(jam, { dryRun: true });
  expect(JSON.stringify(jam.upcoming)).toBe(snapshot);
});

test("stays converged when a guest adds a song between ticks", async () => {
  const rand = mulberry32(11);
  for (let i = 0; i < 200; i++) {
    const { jam, people } = randomJam(rand);
    await settle(jam);
    jam.guestAdds(people[1 + Math.floor(rand() * (people.length - 1))]!);
    await settle(jam);
    expect(plans(jam)).toBeNull();
  }
});

test("a track change between read and apply is a no-op that the next tick fixes", async () => {
  const rand = mulberry32(19);
  let noOps = 0;
  for (let i = 0; i < 200; i++) {
    const { jam } = randomJam(rand);
    const planned = plans(jam);
    if (planned?.kind !== "reorder") continue;
    jam.beforeReorder = () => {
      jam.beforeReorder = null;
      jam.advance();
    };
    const before = jam.upcoming.map((t) => t.uid).join();
    const advancedFirst = jam.upcoming[0]?.uid;
    await tick(jam, { dryRun: false });
    if (advancedFirst === planned.before.uid) {
      noOps++;
      expect(jam.upcoming.map((t) => t.uid).join()).toBe(before.split(",").slice(1).join());
    }
    await settle(jam);
    expect(plans(jam)).toBeNull();
  }
  expect(noOps).toBeGreaterThan(0);
});

test("skips the tick near the end of the current track", async () => {
  const { jam } = randomJam(mulberry32(5));
  const near: Source = { reorder: jam.reorder.bind(jam), remove: jam.remove.bind(jam), readSnapshot: async () => ({ ...(await jam.readSnapshot()), remainingMs: 3000 }) };
  const before = JSON.stringify(jam.upcoming);
  const result = await tick(near, { dryRun: false });
  expect(result.plan).toBeNull();
  expect(JSON.stringify(jam.upcoming)).toBe(before);
});

test("a host with queued picks and a base playlist alternates, then settles", async () => {
  const upcoming = [
    ...[0, 1, 2].map((i): Track => ({ uid: `h${i}`, uri: `spotify:track:h${i}`, queued: true, owner: "host" })),
    ...[0, 1, 2].map((i): Track => ({ uid: `b${i}`, uri: `spotify:track:b${i}`, queued: false, owner: BASE })),
  ];
  const jam = new FakeJam([], upcoming);
  await tick(jam, { dryRun: false });
  expect(jam.upcoming.map((t) => t.owner)).toEqual(["host", BASE, "host", BASE, "host", BASE]);
  expect(plans(jam)).toBeNull();
  const settled = jam.upcoming.map((t) => t.uid);
  await tick(jam, { dryRun: false });
  expect(jam.upcoming.map((t) => t.uid)).toEqual(settled);
});
