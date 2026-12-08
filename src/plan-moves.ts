export type Anchor = { before: string } | { after: string };
export type Move = { uid: string; anchor: Anchor };

export function planMoves(current: readonly string[], desired: readonly string[]): Move[] {
  const currentIndex = new Map<string, number>();
  current.forEach((uid, i) => {
    if (currentIndex.has(uid)) throw new Error(`duplicate uid in current: ${uid}`);
    currentIndex.set(uid, i);
  });
  if (new Set(desired).size !== desired.length) throw new Error("duplicate uid in desired");
  if (current.length !== desired.length || desired.some((uid) => !currentIndex.has(uid))) {
    throw new Error("current and desired are not permutations of each other");
  }
  if (desired.length === 0) return [];

  const stays = new Set(longestIncreasing(desired.map((uid) => currentIndex.get(uid)!)));
  const firstStay = [...Array(desired.length).keys()].find((i) => stays.has(i))!;

  const moves: Move[] = [];
  desired.forEach((uid, i) => {
    if (stays.has(i)) return;
    moves.push({
      uid,
      anchor: i === 0 ? { before: desired[firstStay]! } : { after: desired[i - 1]! },
    });
  });
  return moves;
}

// Positions (into `values`) of one longest strictly increasing subsequence.
function longestIncreasing(values: readonly number[]): number[] {
  const tails: number[] = [];
  const prev: number[] = [];
  values.forEach((v, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[tails[mid]!]! < v) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo > 0 ? tails[lo - 1]! : -1;
    tails[lo] = i;
  });
  const out: number[] = [];
  for (let i = tails.length > 0 ? tails[tails.length - 1]! : -1; i >= 0; i = prev[i]!) out.push(i);
  return out.reverse();
}
