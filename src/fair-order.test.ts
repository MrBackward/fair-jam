import { expect, test } from "bun:test";
import { fairOrder, type Entry } from "./fair-order.ts";

const q = (spec: string): Entry[] =>
  spec.split(" ").filter(Boolean).map((owner, i) => ({ uid: `${owner}${i}`, owner }));
const owners = (entries: Entry[]) => entries.map((e) => e.owner).join("");

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("returns empty and single-owner queues unchanged", () => {
  expect(fairOrder([], [])).toEqual([]);
  expect(fairOrder([], ["a"])).toEqual([]);
  const solo = q("a a a");
  expect(fairOrder(solo, [])).toEqual(solo);
  expect(fairOrder(solo, ["a", "b"])).toEqual(solo);
});

test("interleaves one guest's back to back picks between others", () => {
  expect(owners(fairOrder(q("a a a a a b c"), []))).toBe("abcaaaa");
});

test("keeps each owner's own entries in their original order", () => {
  const out = fairOrder(q("a b a b a"), []);
  expect(out.filter((e) => e.owner === "a").map((e) => e.uid)).toEqual(["a0", "a2", "a4"]);
});

test("never-played owners go before owners in history, ordered by earliest entry", () => {
  expect(owners(fairOrder(q("a b c"), ["a", "b"]))).toBe("cba");
  expect(owners(fairOrder(q("x y a"), ["a"]))).toBe("xya");
  expect(owners(fairOrder(q("y x a"), ["a"]))).toBe("yxa");
});

test("owners who played least recently go first", () => {
  expect(owners(fairOrder(q("a b c"), ["c", "a", "b"]))).toBe("bac");
});

test("the current track's owner does not go first while someone else has entries", () => {
  expect(owners(fairOrder(q("a a b"), ["a"]))).toBe("baa");
  expect(fairOrder(q("a b"), ["a"])[0]!.owner).toBe("b");
});

test("history can name owners with nothing queued", () => {
  expect(owners(fairOrder(q("a a b b"), ["z", "b", "a"]))).toBe("abab");
});

test("does not mutate its inputs", () => {
  const upcoming = q("a a b");
  const history = ["a"];
  fairOrder(upcoming, history);
  expect(owners(upcoming)).toBe("aab");
  expect(history).toEqual(["a"]);
});

test("random queues: permutation, no repeat while others wait, idempotent", () => {
  const rand = mulberry32(42);
  const names = ["a", "b", "c", "d", "e"];
  for (let run = 0; run < 300; run++) {
    const count = Math.floor(rand() * 20);
    const upcoming: Entry[] = Array.from({ length: count }, (_, i) => ({
      uid: `u${i}`,
      owner: names[Math.floor(rand() * names.length)]!,
    }));
    const history = Array.from({ length: Math.floor(rand() * 6) }, () => names[Math.floor(rand() * names.length)]!);

    const out = fairOrder(upcoming, history);
    expect(out.map((e) => e.uid).sort()).toEqual(upcoming.map((e) => e.uid).sort());
    for (const owner of names) {
      const ownIn = upcoming.filter((e) => e.owner === owner).map((e) => e.uid);
      expect(out.filter((e) => e.owner === owner).map((e) => e.uid)).toEqual(ownIn);
    }
    out.forEach((entry, i) => {
      if (i === 0 || out[i - 1]!.owner !== entry.owner) return;
      const rest = out.slice(i);
      expect(rest.every((e) => e.owner === entry.owner)).toBe(true);
    });
    expect(fairOrder(out, history)).toEqual(out);
  }
});
