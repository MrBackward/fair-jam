import { expect, test } from "bun:test";
import { planReorder, type Track } from "./rotation.ts";

// "A:q" is queued by A, "h" is a host context track.
const track = (spec: string, i: number): Track => {
  const [owner, flag] = spec.split(":");
  return { uid: `${i}`, uri: `spotify:track:${i}`, queued: flag === "q", owner: owner === "h" ? "host" : owner! };
};
const upcoming = (spec: string) => spec.split(" ").filter(Boolean).map(track);
const history = (spec: string) => spec.split(" ").filter(Boolean).map((o) => (o === "h" ? "host" : o));

// The queue after the plan lands: moved tracks, then the anchor, then everything not moved.
function applied(spec: string, hist: string): Track[] | null {
  const list = upcoming(spec);
  const plan = planReorder({ history: history(hist), upcoming: list });
  if (!plan) return null;
  const moved = new Set(plan.move.map((t) => t.uid));
  const rest = list.filter((t) => !moved.has(t.uid) && t.uid !== plan.before.uid);
  return [...plan.move, plan.before, ...rest];
}
const owners = (tracks: Track[] | null) => tracks?.map((t) => (t.owner === "host" ? "h" : t.owner)).join(" ");

test("returns null when nothing is queued", () => {
  expect(planReorder({ history: [], upcoming: upcoming("h h h") })).toBeNull();
  expect(planReorder({ history: [], upcoming: [] })).toBeNull();
});

test("returns null when the queue is already fair", () => {
  expect(planReorder({ history: history("h"), upcoming: upcoming("A:q B:q h:q h") })).toBeNull();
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
  const plan = planReorder({ history: history("h"), upcoming: list })!;
  const touched = new Set([...plan.move, plan.before].map((t) => t.uid));
  expect(touched.has("4")).toBe(false);
  expect(touched.has("5")).toBe(false);
});

test("does not play the current track's owner next while someone else has an entry", () => {
  const plan = planReorder({ history: history("A"), upcoming: upcoming("A:q A:q B:q") })!;
  expect([...plan.move, plan.before][0]!.owner).toBe("B");
});
