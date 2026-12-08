import { expect, test } from "bun:test";
import { planMoves, type Move } from "./plan-moves.ts";

function apply(list: readonly string[], moves: readonly Move[]): string[] {
  const out = [...list];
  for (const { uid, anchor } of moves) {
    out.splice(out.indexOf(uid), 1);
    const target = "before" in anchor ? anchor.before : anchor.after;
    const at = out.indexOf(target);
    if (at < 0) throw new Error(`anchor ${target} missing`);
    out.splice("before" in anchor ? at : at + 1, 0, uid);
  }
  return out;
}

function lcsLength(a: readonly string[], b: readonly string[]): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i]![j] = a[i - 1] === b[j - 1] ? dp[i - 1]![j - 1]! + 1 : Math.max(dp[i - 1]![j]!, dp[i]![j - 1]!);
    }
  }
  return dp[a.length]![b.length]!;
}

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ids = (s: string) => s.split("");

test("returns no moves for empty or already ordered lists", () => {
  expect(planMoves([], [])).toEqual([]);
  expect(planMoves(ids("abcd"), ids("abcd"))).toEqual([]);
});

test.each([
  ["abcde", "abcde", 0],
  ["abcde", "bcdea", 1],
  ["abcde", "edcba", 4],
  ["abcdef", "badcfe", 3],
  ["abcdef", "fabcde", 1],
  ["a", "a", 0],
])("%s to %s takes %d moves", (from, to, expected) => {
  const moves = planMoves(ids(from), ids(to));
  expect(moves.length).toBe(expected);
  expect(moves.length).toBe(from.length - lcsLength(ids(from), ids(to)));
  expect(apply(ids(from), moves)).toEqual(ids(to));
});

test("does not mutate its inputs", () => {
  const current = ids("abc");
  const desired = ids("cba");
  planMoves(current, desired);
  expect(current).toEqual(ids("abc"));
  expect(desired).toEqual(ids("cba"));
});

test("throws on duplicates, differing members or differing lengths", () => {
  expect(() => planMoves(["a", "a"], ["a", "a"])).toThrow();
  expect(() => planMoves(["a", "b"], ["a", "a"])).toThrow();
  expect(() => planMoves(["a", "b"], ["a", "c"])).toThrow();
  expect(() => planMoves(["a", "b"], ["a"])).toThrow();
  expect(() => planMoves(["a"], ["a", "b"])).toThrow();
});

test("seeded shuffles round trip with the minimum number of moves", () => {
  const rand = mulberry32(7);
  for (let run = 0; run < 400; run++) {
    const n = Math.floor(rand() * 30);
    const current = Array.from({ length: n }, (_, i) => `t${i}`);
    const desired = [...current];
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [desired[i], desired[j]] = [desired[j]!, desired[i]!];
    }
    const moves = planMoves(current, desired);
    expect(apply(current, moves)).toEqual(desired);
    expect(moves.length).toBe(n - lcsLength(current, desired));
  }
});
