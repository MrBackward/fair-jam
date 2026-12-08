#!/usr/bin/env bun
import { parseArgs } from "node:util";
import type { Owner } from "./fair-order.ts";
import { ensureReachable } from "./launch.ts";
import type { Reorder } from "./rotation.ts";
import { attach, type Spotify } from "./spotify.ts";
import { tick, type Reading } from "./tick.ts";

const HELP = `fair-jam: keep a Spotify Jam rotating person by person.

Usage: fair-jam [options]

  --port <n>        Spotify debug port (default 9222)
  --interval <s>    Seconds between checks (default 5)
  --dry-run         Print what would change without changing anything
  --relaunch        Quit and restart a running Spotify that has no debug port
  --help            Show this text
`;

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "9222" },
    interval: { type: "string", default: "5" },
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

function describe(plan: Reorder, reading: Reading) {
  const name = (owner: Owner) => reading.names[owner] ?? owner;
  const order = [...plan.move, plan.before].slice(0, UPCOMING_SHOWN).map((t) => name(t.owner));
  const songs = plan.move.length === 1 ? "1 song" : `${plan.move.length} songs`;
  return `${dryRun ? "would move" : "moved"} ${songs} · next up: ${order.join(" → ")}`;
}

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
let lastJam: boolean | null = null;
let lastError = "";

while (!stopped) {
  try {
    spotify ??= await attach(port);
    const { reading, plan } = await tick(spotify, { dryRun });
    lastError = "";
    if (reading.jam !== lastJam) {
      lastJam = reading.jam;
      console.log(reading.jam ? `Jam of ${Object.keys(reading.names).length} found${dryRun ? " (dry run)" : ""}.` : "No active Jam. Waiting.");
    }
    const line = plan ? describe(plan, reading) : "";
    if (line && line !== lastLine) console.log(line);
    lastLine = line;
  } catch (error) {
    spotify?.close();
    spotify = null;
    lastJam = null;
    const message = (error as Error).message;
    if (message !== lastError) console.error(`${message}. Retrying every ${values.interval}s.`);
    lastError = message;
  }
  if (!stopped) await pause(intervalMs);
}

spotify?.close();
