import { expect, test } from "bun:test";
import { parseReading } from "./spotify.ts";

const t = (uid: string, provider: string, queuedBy: string | null = null, removed: string[] = []) => ({
  uri: `spotify:track:${uid}`,
  uid,
  provider,
  removed,
  queuedBy,
});
const session = {
  active: true,
  members: [
    { username: "u-host", displayName: "Hana", isCurrentUser: true },
    { username: "u-guest", displayName: "Gus", isCurrentUser: false },
  ],
};

test("owns context tracks as the host and queued tracks as their adder", () => {
  const reading = parseReading({
    current: t("c", "context"),
    prev: [t("p1", "context"), t("p2", "queue", "u-guest")],
    next: [t("n1", "queue", "u-guest"), t("n2", "queue", "u-host"), t("n3", "context")],
    session,
    player: null,
  });
  expect(reading.history).toEqual(["u-host", "u-guest", "u-host"]);
  expect(reading.upcoming.map((x) => [x.owner, x.queued])).toEqual([
    ["u-guest", true],
    ["u-host", true],
    ["u-host", false],
  ]);
  expect(reading.names).toEqual({ "u-host": "You", "u-guest": "Gus" });
  expect(reading.jam).toBe(true);
  expect(reading.remainingMs).toBeNull();
});

test("skips removed tracks and falls back to one host without a session", () => {
  const reading = parseReading({
    current: null,
    prev: [],
    next: [t("n1", "context", null, ["unavailable"]), t("n2", "context")],
    session: null,
    player: null,
  });
  expect(reading.upcoming.map((x) => x.uid)).toEqual(["n2"]);
  expect(reading.jam).toBe(false);
  expect(reading.history).toEqual([]);
});

test("computes the time left from the player state", () => {
  const now = Date.now();
  const reading = parseReading({
    current: null, prev: [], next: [], session: null,
    player: { position: 1000, duration: 11_000, timestamp: now - 2000, isPaused: false, speed: 1 },
  });
  expect(reading.remainingMs).toBeGreaterThan(7500);
  expect(reading.remainingMs).toBeLessThanOrEqual(8000);
});

test("names what is missing when the shape is wrong", () => {
  expect(() => parseReading({ current: null, prev: [], next: [{ uri: "x" }], session: null, player: null })).toThrow(
    /next tracks entry has no uri or uid/,
  );
  expect(() => parseReading({ current: null, prev: [], next: [], session: { active: true, members: [] }, player: null })).toThrow(
    /current user/,
  );
});
