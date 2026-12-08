import { expect, test } from "bun:test";
import { BASE, plan, type Track } from "./rotation.ts";

// "A:q" is queued by A, "h" is a host context track.
const track = (spec: string, i: number): Track => {
  const [owner, flag] = spec.split(":");
  return { uid: `${i}`, uri: `spotify:track:${i}`, queued: flag === "q", owner: owner === "h" ? "host" : owner! };
};
const reorderOf = (snapshot: Parameters<typeof plan>[0]) => {
  const step = plan(snapshot);
  return step?.kind === "reorder" ? step : null;
};
const upcoming = (spec: string) => spec.split(" ").filter(Boolean).map(track);
const history = (spec: string) => spec.split(" ").filter(Boolean).map((o) => (o === "h" ? "host" : o));

// The queue after the plan lands: moved tracks, then the anchor, then everything not moved.
function applied(spec: string, hist: string): Track[] | null {
  const list = upcoming(spec);
  const step = reorderOf({ history: history(hist), upcoming: list });
  if (!step) return null;
  const moved = new Set(step.move.map((t) => t.uid));
  const rest = list.filter((t) => !moved.has(t.uid) && t.uid !== step.before.uid);
  return [...step.move, step.before, ...rest];
}
const owners = (tracks: Track[] | null) => tracks?.map((t) => (t.owner === "host" ? "h" : t.owner)).join(" ");

test("returns null when nothing is queued", () => {
  expect(plan({ history: [], upcoming: upcoming("h h h") })).toBeNull();
  expect(plan({ history: [], upcoming: [] })).toBeNull();
});

test("returns null when the queue is already fair", () => {
  expect(plan({ history: history("h"), upcoming: upcoming("A:q B:q h:q h") })).toBeNull();
});

test("interleaves a guest's picks with the host's context tracks", () => {
  expect(owners(applied("A:q A:q A:q h h h h", "h"))).toBe("A h A h A h h");
});

test("plays the host's queued picks before pulled context tracks", () => {
  const result = applied("A:q A:q A:q h:q h h", "A")!;
  expect(owners(result)).toBe("h A h A h A");
  expect(result.filter((t) => t.owner === "host").map((t) => t.uid)).toEqual(["3", "4", "5"]);
});

test("leaves the context tail alone", () => {
  const list = upcoming("A:q A:q h h h h");
  const step = reorderOf({ history: history("h"), upcoming: list })!;
  const touched = new Set([...step.move, step.before].map((t) => t.uid));
  expect(touched.has("4")).toBe(false);
  expect(touched.has("5")).toBe(false);
});

test("does not play the current track's owner next while someone else has an entry", () => {
  const step = reorderOf({ history: history("A"), upcoming: upcoming("A:q A:q B:q") })!;
  expect([...step.move, step.before][0]!.owner).toBe("B");
});

const pick = (uid: string, uri: string): Track => ({ uid, uri, queued: true, owner: "A" });
const pulled = (uid: string, uri: string): Track => ({ uid, uri, queued: true, owner: BASE });
const context = (uid: string, uri: string): Track => ({ uid, uri, queued: false, owner: BASE });

test("drops only the pulled base copy of a song a person queued", () => {
  const step = plan({ history: [], upcoming: [pick("p", "x"), pulled("b", "x"), pulled("other", "y")] });
  expect(step).toEqual({ kind: "remove", tracks: [pulled("b", "x")] });
});

test("never pulls a context copy of a person's song into the queue", () => {
  const upcoming = [pick("p1", "x"), pick("p2", "z"), pick("p3", "w"), context("c", "x"), context("d", "d1"), context("e", "e1")];
  const step = reorderOf({ history: ["A"], upcoming });
  expect(step).not.toBeNull();
  expect([...step!.move, step!.before].map((t) => t.uid)).toContain("d");
  expect([...step!.move, step!.before].map((t) => t.uid)).not.toContain("c");
});

test("leaves two base copies of one song alone when no person queued it", () => {
  expect(plan({ history: [], upcoming: [pick("p", "z"), pulled("b1", "x"), pulled("b2", "x")] })).toBeNull();
});

test("a remove step comes alone, before any reorder", () => {
  const step = plan({ history: [], upcoming: [pick("p1", "x"), pick("p2", "y"), pulled("b", "x"), context("c", "k")] });
  expect(step?.kind).toBe("remove");
});
