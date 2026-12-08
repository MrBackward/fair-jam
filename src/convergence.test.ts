import { expect, test } from "bun:test";
import type { Owner } from "./fair-order.ts";
import { BASE, plan, type Reorder, type Track } from "./rotation.ts";
import { mulberry32 } from "./test-support.ts";
import { tick, type Reading, type Source } from "./tick.ts";

// Follows Spotify's reorderQueue: a no-op when the anchor is gone or among the items,
// and moved items become queue entries when the anchor is one. The revision bumps on every change
// to the queue, whoever makes it, and a write given a stale revision is refused.
class FakeJam implements Source {
  nextId = 0;
  revision = 0;
  beforeWrite: (() => void) | null = null;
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
      revision: String(this.revision),
    };
  }

  private writable(revision: string) {
    this.beforeWrite?.();
    return revision === String(this.revision);
  }

  async remove(tracks: Track[], revision: string) {
    if (!this.writable(revision)) return false;
    const gone = new Set(tracks.map((t) => t.uid));
    this.upcoming = this.upcoming.filter((t) => !gone.has(t.uid));
    this.revision++;
    return true;
  }

  async reorder({ move, before }: Reorder, revision: string) {
    if (!this.writable(revision)) return false;
    const anchor = this.upcoming.find((t) => t.uid === before.uid);
    if (!anchor) return true;
    const items = move.flatMap((m) => this.upcoming.filter((t) => t.uid === m.uid));
    if (items.some((t) => t.uid === anchor.uid)) return true;
    const ids = new Set(items.map((t) => t.uid));
    const rest = this.upcoming.filter((t) => !ids.has(t.uid));
    if (anchor.queued) for (const t of items) t.queued = true;
    rest.splice(rest.indexOf(anchor), 0, ...items);
    this.upcoming = rest;
    this.revision++;
    return true;
  }

  advance() {
    const played = this.upcoming.shift();
    if (played) this.history.unshift(played.owner);
    this.revision++;
  }

  guestAdds(owner: Owner) {
    const id = this.nextId++;
    const at = this.upcoming.filter((t) => t.queued).length;
    this.upcoming.splice(at, 0, { uid: `t${id}`, uri: `spotify:track:${id}`, queued: true, owner });
    this.revision++;
    return `t${id}`;
  }

  someoneRemoves(uid: string) {
    this.upcoming = this.upcoming.filter((t) => t.uid !== uid);
    this.revision++;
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

// Ticks the way the CLI does, carrying each tick's revision into the next.
function ticker(source: Source, dryRun = false) {
  let settledRevision: string | null = null;
  return async () => {
    const result = await tick(source, { dryRun, settledRevision });
    settledRevision = result.reading.revision;
    return result;
  };
}

// Ticks until there is nothing left to plan, failing if that takes too long.
async function settle(jam: FakeJam, step = ticker(jam)) {
  for (let ticks = 0; ticks < 12; ticks++) {
    if ((await step()).plan === null) return;
  }
  throw new Error("the queue did not settle");
}

function jamWithPlan(seed: number) {
  const rand = mulberry32(seed);
  for (;;) {
    const found = randomJam(rand);
    if (plans(found.jam)) return found;
  }
}

const personUris = (jam: FakeJam) => new Set(jam.upcoming.filter((t) => t.owner !== BASE).map((t) => t.uri));

test("settles with each song once and every person's pick kept, across random queues", async () => {
  const rand = mulberry32(7);
  let dropped = 0;
  for (let i = 0; i < 400; i++) {
    const { jam } = randomJam(rand);
    const step = ticker(jam);
    const picks = jam.upcoming.filter((t) => t.owner !== BASE).map((t) => t.uid);
    const before = jam.upcoming.length;
    await settle(jam, step);
    const uids = new Set(jam.upcoming.map((t) => t.uid));
    for (const uid of picks) expect(uids.has(uid)).toBe(true);
    const wanted = personUris(jam);
    for (const t of jam.upcoming) if (t.owner === BASE && t.queued) expect(wanted.has(t.uri)).toBe(false);
    dropped += before - jam.upcoming.length;
    const settled = jam.upcoming.map((t) => t.uid);
    await step();
    await step();
    expect(jam.upcoming.map((t) => t.uid)).toEqual(settled);
  }
  expect(dropped).toBeGreaterThan(0);
});

test("does not act on the first tick, then acts once the revision repeats", async () => {
  const { jam } = jamWithPlan(2);
  const step = ticker(jam);
  const before = JSON.stringify(jam.upcoming);
  const first = await step();
  expect(first.held).toBe(true);
  expect(JSON.stringify(jam.upcoming)).toBe(before);
  const second = await step();
  expect(second.held).toBe(false);
  expect(second.skipped).toBe(false);
  expect(JSON.stringify(jam.upcoming)).not.toBe(before);
});

test("does not act on a tick where the revision differs from the previous tick", async () => {
  const { jam, people } = jamWithPlan(4);
  const step = ticker(jam);
  await step();
  jam.guestAdds(people[1]!);
  const before = JSON.stringify(jam.upcoming);
  const result = await step();
  expect(result.held).toBe(true);
  expect(JSON.stringify(jam.upcoming)).toBe(before);
});

test("waits one tick after its own write", async () => {
  const { jam } = jamWithPlan(6);
  const step = ticker(jam);
  await step();
  await step();
  const after = JSON.stringify(jam.upcoming);
  const next = await step();
  if (next.plan) expect(next.held).toBe(true);
  expect(JSON.stringify(jam.upcoming)).toBe(after);
});

test("a dry run changes nothing", async () => {
  const { jam } = randomJam(mulberry32(3));
  const snapshot = JSON.stringify(jam.upcoming);
  const step = ticker(jam, true);
  for (let i = 0; i < 4; i++) await step();
  expect(JSON.stringify(jam.upcoming)).toBe(snapshot);
});

test("a song added by someone else survives, whether it lands between ticks or between read and write", async () => {
  const rand = mulberry32(11);
  for (let i = 0; i < 200; i++) {
    const { jam, people } = randomJam(rand);
    const step = ticker(jam);
    const guest = people[1 + Math.floor(rand() * (people.length - 1))]!;
    for (let n = Math.floor(rand() * 3); n > 0; n--) await step();
    const added: string[] = [];
    if (rand() < 0.5) added.push(jam.guestAdds(guest));
    else {
      jam.beforeWrite = () => {
        jam.beforeWrite = null;
        added.push(jam.guestAdds(guest));
      };
    }
    await settle(jam, step);
    jam.beforeWrite = null;
    for (const uid of added) expect(jam.upcoming.some((t) => t.uid === uid)).toBe(true);
    expect(plans(jam)).toBeNull();
  }
});

test("a song removed by someone else between the read and the write stays removed", async () => {
  let refusedWrites = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { jam } = jamWithPlan(seed);
    const step = ticker(jam);
    const victim = jam.upcoming.find((t) => t.owner !== BASE);
    if (!victim) continue;
    await step();
    jam.beforeWrite = () => {
      jam.beforeWrite = null;
      jam.someoneRemoves(victim.uid);
    };
    const result = await step();
    expect(result.skipped).toBe(true);
    refusedWrites++;
    expect(jam.upcoming.some((t) => t.uid === victim.uid)).toBe(false);
    await settle(jam, step);
    expect(jam.upcoming.some((t) => t.uid === victim.uid)).toBe(false);
    expect(plans(jam)).toBeNull();
  }
  expect(refusedWrites).toBeGreaterThan(0);
});

test("a track change between read and write is refused and the later ticks fix it", async () => {
  const rand = mulberry32(19);
  let refused = 0;
  for (let i = 0; i < 200; i++) {
    const { jam } = randomJam(rand);
    const step = ticker(jam);
    if (!plans(jam)) continue;
    await step();
    jam.beforeWrite = () => {
      jam.beforeWrite = null;
      jam.advance();
    };
    const before = jam.upcoming.map((t) => t.uid).join();
    const result = await step();
    if (result.skipped) {
      refused++;
      expect(jam.upcoming.map((t) => t.uid).join()).toBe(before.split(",").slice(1).join());
    }
    await settle(jam, step);
    expect(plans(jam)).toBeNull();
  }
  expect(refused).toBeGreaterThan(0);
});

test("skips the tick near the end of the current track", async () => {
  const { jam } = randomJam(mulberry32(5));
  const near: Source = { reorder: jam.reorder.bind(jam), remove: jam.remove.bind(jam), readSnapshot: async () => ({ ...(await jam.readSnapshot()), remainingMs: 3000 }) };
  const before = JSON.stringify(jam.upcoming);
  const step = ticker(near);
  await step();
  const result = await step();
  expect(result.plan).toBeNull();
  expect(JSON.stringify(jam.upcoming)).toBe(before);
});

test("a host with queued picks and a base playlist alternates, then settles", async () => {
  const upcoming = [
    ...[0, 1, 2].map((i): Track => ({ uid: `h${i}`, uri: `spotify:track:h${i}`, queued: true, owner: "host" })),
    ...[0, 1, 2].map((i): Track => ({ uid: `b${i}`, uri: `spotify:track:b${i}`, queued: false, owner: BASE })),
  ];
  const jam = new FakeJam([], upcoming);
  const step = ticker(jam);
  await settle(jam, step);
  expect(jam.upcoming.map((t) => t.owner)).toEqual(["host", BASE, "host", BASE, "host", BASE]);
  const settled = jam.upcoming.map((t) => t.uid);
  await step();
  await step();
  expect(jam.upcoming.map((t) => t.uid)).toEqual(settled);
});
