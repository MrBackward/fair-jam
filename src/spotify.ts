import type { Owner } from "./fair-order.ts";
import { connect, pageSocketUrl, type Cdp } from "./cdp.ts";
import { BASE, type Track } from "./rotation.ts";
import type { Reading, Source } from "./tick.ts";

export const HOST: Owner = "host";

// Spotify minifies class names, so objects are found by the methods and own keys they carry.
const DISCOVER = `function () {
  const has = (o, ...names) => names.every((n) => typeof o[n] === "function");
  const found = {};
  for (const o of this) {
    try {
      if (!o || typeof o !== "object" || Array.isArray(o)) continue;
      const own = Object.keys(o);
      if (own.length === 0) continue;
      if (!found.queue && own.includes("_queue") && has(o, "reorderQueue", "insertIntoQueue", "getInternalQueue")) found.queue = o;
      if (!found.session && own.includes("currentSession") && has(o, "getCurrentSession")) found.session = o;
      if (!found.player && has(o, "getState", "skipToNext")) found.player = o;
    } catch {}
  }
  globalThis.__fairJam = found;
  return { queue: Boolean(found.queue), session: Boolean(found.session), player: Boolean(found.player) };
}`;

const READ = `(() => {
  const f = globalThis.__fairJam;
  if (!f) throw new Error("fair-jam handles are gone from the page");
  const track = (x) => {
    const c = x.contextTrack ?? {};
    // Spotify's own reorder matches by uri when a track has no uid, so the uri stands in for it.
    return { uri: c.uri, uid: c.uid || c.uri, provider: x.provider, removed: x.removed, queuedBy: c.metadata?.queued_by ?? null, interactionId: c.metadata?.interaction_id ?? null };
  };
  const q = f.queue.getInternalQueue();
  const revision = q.queueRevision == null ? null : String(q.queueRevision);
  const s = f.session.currentSession;
  const p = f.player?.getState?.();
  return {
    revision,
    current: q.track ? track(q.track) : null,
    next: q.nextTracks.map(track),
    prev: q.prevTracks.map(track),
    session: s ? { active: s.active, members: s.sessionMembers.map((m) => ({ username: m.username, displayName: m.displayName, isCurrentUser: m.isCurrentUser })) } : null,
    player: p ? { position: p.positionAsOfTimestamp, duration: p.duration, timestamp: p.timestamp, isPaused: p.isPaused, speed: p.speed } : null,
  };
})()`;

type RawTrack = { uri: string; uid: string; provider: string; queuedBy: string | null; interactionId: string | null };
type Member = { username: string; displayName: string | null; isCurrentUser: boolean };

function expectShape(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`Unexpected Spotify data: ${what}. The client may have changed.`);
}

const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === "string" && v !== "";

function parseTrack(v: unknown, where: string): RawTrack & { removed: boolean } {
  expectShape(isObject(v), `${where} entry is not an object`);
  expectShape(isString(v.uri) && isString(v.uid), `${where} entry has no uri or uid`);
  expectShape(isString(v.provider), `${where} entry has no provider`);
  return { uri: v.uri, uid: v.uid, provider: v.provider, queuedBy: isString(v.queuedBy) ? v.queuedBy : null, interactionId: isString(v.interactionId) ? v.interactionId : null, removed: Array.isArray(v.removed) && v.removed.length > 0 };
}

function parseTracks(v: unknown, where: string) {
  expectShape(Array.isArray(v), `${where} is not a list`);
  return v.map((t) => parseTrack(t, where)).filter((t) => !t.removed);
}

function parseMembers(session: unknown): Member[] | null {
  if (session === null) return null;
  expectShape(isObject(session) && Array.isArray(session.members), "the Jam session has no member list");
  if (session.active !== true) return null;
  return session.members.map((m: unknown) => {
    expectShape(isObject(m) && isString(m.username), "a Jam member has no username");
    return { username: m.username, displayName: isString(m.displayName) ? m.displayName : null, isCurrentUser: m.isCurrentUser === true };
  });
}

function remainingMs(player: unknown): number | null {
  if (!isObject(player)) return null;
  const { position, duration, timestamp, isPaused, speed } = player;
  if (![position, duration, timestamp].every((n) => typeof n === "number")) return null;
  const elapsed = isPaused ? 0 : (Date.now() - timestamp) * (typeof speed === "number" ? speed : 1);
  return Math.max(0, duration - (position + elapsed));
}

export function parseReading(raw: unknown): Reading {
  expectShape(isObject(raw), "the queue read returned no object");
  expectShape(isString(raw.revision), "the queue has no revision");
  const members = parseMembers(raw.session);
  let host = HOST;
  const names: Record<Owner, string> = {};
  if (members) {
    const me = members.find((m) => m.isCurrentUser);
    expectShape(me !== undefined, "no Jam member is marked as the current user");
    host = me.username;
    for (const m of members) names[m.username] = m.displayName ?? m.username;
  }
  names[host] = "You";
  names[BASE] = "Base";

  const current = raw.current === null ? null : parseTrack(raw.current, "current track");
  const prev = parseTracks(raw.prev, "previous tracks");
  const next = parseTracks(raw.next, "next tracks");

  // Spotify stamps a base track pulled into the queue with the host's name but keeps the base playlist's interaction id.
  const isBase = (t: RawTrack) => t.provider !== "queue";
  const baseTrack = next.find(isBase) ?? (current && isBase(current) ? current : undefined) ?? prev.findLast(isBase);
  const marker = baseTrack?.interactionId ?? null;
  const ownerOf = (t: RawTrack) =>
    isBase(t) || (marker !== null && t.interactionId === marker) ? BASE : (t.queuedBy ?? host);

  const upcoming: Track[] = next.map((t) => ({ uid: t.uid, uri: t.uri, queued: t.provider === "queue", owner: ownerOf(t) }));
  const history = [...(current ? [current] : []), ...prev.reverse()].map(ownerOf);
  return { history, upcoming, names, jam: members !== null, remainingMs: remainingMs(raw.player), revision: raw.revision };
}

export type Spotify = Source & { close(): void };

export async function attach(port: number): Promise<Spotify> {
  const cdp: Cdp = await connect(await pageSocketUrl(port));
  try {
    const found = (await cdp.callOnHeapObjects(DISCOVER)) as { queue: boolean; session: boolean };
    if (!found.queue) throw new Error("Spotify's queue object was not found, the client may have changed");
    if (!found.session) throw new Error("Spotify's Jam session object was not found, the client may have changed");
  } catch (error) {
    cdp.close();
    throw error;
  }

  // The revision check and the write run in one expression, so nothing can change the queue between them.
  const guarded = async (call: string, revision: string) =>
    (await cdp.evaluate(
      `(() => { const queue = globalThis.__fairJam.queue; if (String(queue.getInternalQueue().queueRevision) !== ${JSON.stringify(revision)}) return false; return ${call}.then(() => true); })()`,
    )) === true;

  return {
    async readSnapshot() {
      return parseReading(await cdp.evaluate(READ));
    },
    async reorder({ move, before }, revision) {
      const items = move.map(({ uri, uid }) => ({ uri, uid }));
      const anchor = { uri: before.uri, uid: before.uid };
      return guarded(`queue.reorderQueue(${JSON.stringify(items)}, { before: ${JSON.stringify(anchor)} })`, revision);
    },
    async remove(tracks, revision) {
      const items = tracks.map(({ uri, uid }) => ({ uri, uid }));
      return guarded(`queue.removeFromQueue(${JSON.stringify(items)})`, revision);
    },
    close: () => cdp.close(),
  };
}
