#!/usr/bin/env bun
import { parseArgs } from "node:util";
import type { Owner } from "./fair-order.ts";
import { ensureReachable } from "./launch.ts";
import { BASE, type Plan } from "./rotation.ts";
import { attach, type Spotify } from "./spotify.ts";
import { tick, type Reading } from "./tick.ts";

const HELP = `fair-jam: keep a Spotify Jam rotating person by person.

Usage: fair-jam [options]

  --port <n>        Spotify debug port (default 9222)
  --interval <s>    Seconds between checks (default 3)
  --dry-run         Print what would change without changing anything
  --relaunch        Quit and restart a running Spotify that has no debug port
  --help            Show this text
`;

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "9222" },
    interval: { type: "string", default: "3" },
    "dry-run": { type: "boolean", default: false },
    relaunch: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

if (values.help) {
  console.log(HELP);
  process.exit(0);
}

const port = Number(values.port);
const intervalMs = Number(values.interval) * 1000;
if (!Number.isInteger(port) || port <= 0 || !(intervalMs > 0)) {
  console.error("--port must be a whole number and --interval a positive number of seconds.\n\n" + HELP);
  process.exit(2);
}
const dryRun = values["dry-run"];

const UPCOMING_SHOWN = 5;

function describe(plan: Plan, reading: Reading) {
  if (plan.kind === "remove") {
    const songs = plan.tracks.length === 1 ? "1 base song" : `${plan.tracks.length} base songs`;
    return `${dryRun ? "would drop" : "dropped"} ${songs} that someone already queued`;
  }
  const name = (owner: Owner) => reading.names[owner] ?? owner;
  const order = [...plan.move, plan.before].slice(0, UPCOMING_SHOWN).map((t) => name(t.owner));
  const songs = plan.move.length === 1 ? "1 song" : `${plan.move.length} songs`;
  return `${dryRun ? "would move" : "moved"} ${songs} · next up: ${order.join(" → ")}`;
}

function status(reading: Reading, plan: Plan | null, held: boolean) {
  if (!reading.jam) return "No active Jam. Waiting.";
  const name = (owner: Owner) => reading.names[owner] ?? owner;
  const people = Object.keys(reading.names).filter((o) => o !== BASE).map(name);
  const counts = new Map<Owner, number>();
  for (const t of reading.upcoming) if (t.queued) counts.set(t.owner, (counts.get(t.owner) ?? 0) + 1);
  const queued = [...counts].map(([owner, n]) => `${name(owner)} ${n}`).join(", ") || "nothing";
  const onePerson = new Set(reading.upcoming.map((t) => t.owner)).size < 2;
  const verdict =
    plan && held
      ? "waiting for the queue to settle"
      : plan?.kind === "remove"
        ? "dropping repeats"
        : onePerson
          ? "all one person's, nothing to rotate"
          : plan
            ? "rotating"
            : "already in fair order, nothing to move";
  return `Jam of ${people.length} (${people.join(", ")}) · queued: ${queued} · ${verdict}${dryRun ? " (dry run)" : ""}`;
}

const stamp = () => new Date().toLocaleTimeString("en-GB");
const log = (line: string) => console.log(`${stamp()}  ${line}`);

let stopped = false;
let wake: () => void = () => {};
process.on("SIGINT", () => {
  stopped = true;
  wake();
});
const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    wake = () => (clearTimeout(timer), resolve());
  });

try {
  await ensureReachable(port, { relaunch: values.relaunch });
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

let spotify: Spotify | null = null;
let lastLine = "";
let lastStatus = "";
let lastError = "";
let settledRevision: string | null = null;

while (!stopped) {
  try {
    spotify ??= await attach(port);
    const { reading, plan, held, skipped } = await tick(spotify, { dryRun, settledRevision });
    settledRevision = reading.revision;
    lastError = "";
    const now = status(reading, plan, held);
    if (now !== lastStatus) log(now);
    lastStatus = now;
    if (skipped) log("the queue changed just before the write, so nothing was moved");
    const line = plan && !held && !skipped ? describe(plan, reading) : "";
    if (line && line !== lastLine) log(line);
    lastLine = line;
  } catch (error) {
    spotify?.close();
    spotify = null;
    lastStatus = "";
    settledRevision = null;
    const message = (error as Error).message;
    if (message !== lastError) log(`${message}. Retrying every ${values.interval}s.`);
    lastError = message;
  }
  if (!stopped) await pause(intervalMs);
}

spotify?.close();
