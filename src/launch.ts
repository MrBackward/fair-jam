import { pageSocketUrl } from "./cdp.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function portAnswers(port: number) {
  try {
    await pageSocketUrl(port);
    return true;
  } catch {
    return false;
  }
}

async function run(command: string[]) {
  const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
  return { code: await proc.exited, out: await new Response(proc.stdout).text() };
}

const isRunning = async () => (await run(["pgrep", "-x", "Spotify"])).code === 0;

async function waitFor(condition: () => Promise<boolean>, timeoutMs: number) {
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; await sleep(500)) {
    if (await condition()) return true;
  }
  return false;
}

async function launchWithPort(port: number) {
  await run(["open", "-a", "Spotify", "--args", `--remote-debugging-port=${port}`]);
  if (!(await waitFor(() => portAnswers(port), 30_000))) {
    throw new Error(`Spotify started but port ${port} did not open within 30 seconds`);
  }
}

export async function ensureReachable(port: number, options: { relaunch: boolean }): Promise<void> {
  if (await portAnswers(port)) return;
  if (process.platform !== "darwin") {
    throw new Error(`Nothing answers on port ${port}. Starting Spotify for you works on macOS only. Start Spotify with --remote-debugging-port=${port}.`);
  }
  if (!(await isRunning())) return launchWithPort(port);

  if (!options.relaunch) {
    throw new Error(
      `Spotify is running without the debug port. It needs a relaunch, which stops the music for a few seconds. Run again with --relaunch to allow it.`,
    );
  }
  await run(["osascript", "-e", 'tell application "Spotify" to quit']);
  if (!(await waitFor(async () => !(await isRunning()), 20_000))) {
    throw new Error("Spotify did not quit within 20 seconds. Quit it yourself and run again.");
  }
  await launchWithPort(port);
}
