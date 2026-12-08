import { expect, test } from "bun:test";
import { BASE } from "./rotation.ts";
import { parseReading } from "./spotify.ts";

const BASE_ID = "base-interaction";
const t = (
  uid: string,
  provider: string,
  queuedBy: string | null = null,
  interactionId: string | null = null,
  removed: string[] = [],
) => ({
  uri: `spotify:track:${uid}`,
  uid,
  provider,
  removed,
  queuedBy,
  interactionId,
});
const base = (uid: string) => t(uid, "context", null, BASE_ID);
const pulled = (uid: string) => t(uid, "queue", "u-host", BASE_ID);
const session = {
  active: true,
  members: [
    { username: "u-host", displayName: "Hana", isCurrentUser: true },
    { username: "u-guest", displayName: "Gus", isCurrentUser: false },
  ],
};

test("owns base tracks as Base and picks as their adder", () => {
  const reading = parseReading({
    revision: "7",
    current: base("c"),
    prev: [base("p1"), t("p2", "queue", "u-guest", "g1")],
    next: [t("n1", "queue", "u-guest", "g2"), t("n2", "queue", "u-host", "h1"), base("n3")],
    session,
    player: null,
  });
  expect(reading.history).toEqual([BASE, "u-guest", BASE]);
  expect(reading.upcoming.map((x) => [x.owner, x.queued])).toEqual([
    ["u-guest", true],
    ["u-host", true],
    [BASE, false],
  ]);
  expect(reading.names).toEqual({ "u-host": "You", "u-guest": "Gus", [BASE]: "Base" });
  expect(reading.jam).toBe(true);
  expect(reading.remainingMs).toBeNull();
  expect(reading.revision).toBe("7");
});

test("a queue entry sharing the base interaction id is Base even though the host queued it", () => {
  const reading = parseReading({
    revision: "7",
    current: base("c"),
    prev: [],
    next: [pulled("n1"), t("n2", "queue", "u-host", "h1"), base("n3")],
    session,
    player: null,
  });
  expect(reading.upcoming.map((x) => x.owner)).toEqual([BASE, "u-host", BASE]);
});

test("history follows the same rule", () => {
  const reading = parseReading({
    revision: "7",
    current: pulled("c"),
    prev: [t("p1", "queue", "u-host", "h1"), pulled("p2"), base("p3")],
    next: [base("n1")],
    session,
    player: null,
  });
  expect(reading.history).toEqual([BASE, BASE, BASE, "u-host"]);
});

test("takes the base marker from the current track, then from history", () => {
  const fromCurrent = parseReading({
    revision: "7",
    current: base("c"),
    prev: [],
    next: [pulled("n1")],
    session,
    player: null,
  });
  expect(fromCurrent.upcoming.map((x) => x.owner)).toEqual([BASE]);

  const fromHistory = parseReading({
    revision: "7",
    current: pulled("c"),
    prev: [base("p1")],
    next: [pulled("n1"), t("n2", "queue", "u-host", "h1")],
    session,
    player: null,
  });
  expect(fromHistory.upcoming.map((x) => x.owner)).toEqual([BASE, "u-host"]);
});

test("without any base track, queue entries fall back to their adder and null ids never match", () => {
  const reading = parseReading({
    revision: "7",
    current: t("c", "queue", "u-host"),
    prev: [t("p1", "queue", "u-guest")],
    next: [t("n1", "queue", "u-guest"), t("n2", "queue", null), t("n3", "queue", "u-host")],
    session,
    player: null,
  });
  expect(reading.upcoming.map((x) => x.owner)).toEqual(["u-guest", "u-host", "u-host"]);
  expect(reading.history).toEqual(["u-host", "u-guest"]);
});

test("skips removed tracks and falls back to one host without a session", () => {
  const reading = parseReading({
    revision: "7",
    current: null,
    prev: [],
    next: [t("n1", "context", null, null, ["unavailable"]), t("n2", "context")],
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
    revision: "7", current: null, prev: [], next: [], session: null,
    player: { position: 1000, duration: 11_000, timestamp: now - 2000, isPaused: false, speed: 1 },
  });
  expect(reading.remainingMs).toBeGreaterThan(7500);
  expect(reading.remainingMs).toBeLessThanOrEqual(8000);
});

test("names what is missing when the shape is wrong", () => {
  expect(() => parseReading({ revision: "7", current: null, prev: [], next: [{ uri: "x" }], session: null, player: null })).toThrow(
    /next tracks entry has no uri or uid/,
  );
  expect(() => parseReading({ revision: "7", current: null, prev: [], next: [], session: { active: true, members: [] }, player: null })).toThrow(
    /current user/,
  );
});

test("fails clearly when the queue has no revision", () => {
  expect(() => parseReading({ revision: null, current: null, prev: [], next: [], session: null, player: null })).toThrow(
    /no revision/,
  );
  expect(() => parseReading({ current: null, prev: [], next: [], session: null, player: null })).toThrow(/no revision/);
});
