# fair-jam

fair-jam keeps a Spotify Jam rotating person by person. Spotify plays queued songs in the order they were added, so one guest's five picks play back to back. Run fair-jam while you host and it reorders the queue so everyone gets a turn.

It is for the person hosting the Jam. Guests join and queue through the normal Jam link and do nothing differently.

## How the rotation works

The playlist your Jam started from, the base playlist, takes its own turn like a person. The songs you queue yourself are your turn, so with a friend the order is You, Friend, Base, and on your own it is You, Base, You, Base. Base songs come in the order Spotify would have played them. Turn on Spotify's shuffle to shuffle them. Each person's own songs keep the order they were added in. Whoever played least recently goes next, and a person who has no songs left drops out until they add more. fair-jam checks every few seconds and waits for the queue to stay unchanged for one check before it moves anything, so a song a guest adds is slotted in after about two checks.

If someone queues a song that is also coming up from the base playlist, fair-jam drops the base copy from the queue so the song plays once.

## Requirements

- macOS
- The Spotify desktop app, signed in to the host account
- [bun](https://bun.sh) 1.4 or later

Run fair-jam on the Mac that hosts the Jam.

## Install and run

```sh
git clone git@github.com:MrBackward/fair-jam.git
cd fair-jam
bun install
bun start
```

fair-jam needs Spotify to open a local debug port. If Spotify is closed, fair-jam starts it with the port open. If Spotify is already running without the port, fair-jam stops and tells you. Run `bun start --relaunch` to let it quit and restart Spotify, which stops the music for a few seconds.

Press Ctrl-C to stop. The queue stays as it was.

Try `bun start --dry-run` first. It prints what fair-jam would change and changes nothing.

fair-jam prints who is in the Jam and what is queued whenever that changes, and a line each time it moves songs:

```
Jam of 3 (You, Alice, Bob) · queued: You 2, Base 1, Alice 3 · rotating
moved 3 songs · next up: Alice → You → Base → Alice
```

When only one side has songs, there is nothing to rotate, and it says so.

## Flags

| Flag | Default | Meaning |
| --- | --- | --- |
| `--port <n>` | `9222` | The Spotify debug port. |
| `--interval <s>` | `3` | Seconds between checks. |
| `--dry-run` | off | Print the changes without making them. |
| `--relaunch` | off | Quit and restart a running Spotify that has no debug port. |
| `--help` | | Show the flags. |

fair-jam skips a check when the current song has under 10 seconds left, so it never swaps songs at the last moment.

## How it works and what can break

Spotify has no supported way to reorder a Jam queue. fair-jam connects to the desktop app through Chrome's DevTools debug port, finds Spotify's internal queue and session objects, and calls the queue's own reorder function. These are internal calls, not a documented API.

- fair-jam writes Spotify's whole queue back each time it moves songs. Spotify's copy can lag behind for a moment after any change, so fair-jam waits until the queue has been unchanged for a few seconds, and skips a write if the queue changed since it looked. A change made in the same split second as a write can still be lost, because Spotify gives no way to check.
- A Spotify update can rename or change those internals and stop fair-jam working. It then reports what it could not find. Nothing is fixed automatically.
- This is outside Spotify's developer terms. It uses no Spotify account credentials and no web API, but you run it at your own risk.
- While the debug port is open, any program on your Mac can control the Spotify client. Close Spotify and reopen it normally when you are done to close the port.
- If you switch to a different playlist mid-Jam, base songs already moved into the queue from the old one count as yours.
- fair-jam sends nothing off your Mac. Names and song titles appear only in your terminal.

## Development

```sh
bun test
bun run typecheck
```

The ordering rule is in `src/fair-order.ts` and `src/rotation.ts`. `src/spotify.ts` is the only file that knows Spotify's internal shapes.
