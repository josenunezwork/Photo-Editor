// Command-line arguments for `npm run app:walk`. Pure.
import { requireDriveUrl } from '../lib/guards';

export interface WalkOptions {
  readonly minutes: number;
  readonly seed: number;
  /** A running dev server; null starts one of its own on `port`. */
  readonly url: string | null;
  readonly port: number;
  readonly replay: string | null;
  readonly out: string | null;
  readonly width: number;
  readonly height: number;
  readonly scheme: 'dark' | 'light';
  readonly big: boolean;
  /** Window, theme and photo size change with every seed. */
  readonly vary: boolean;
  /** No new walk starts, and a walk pauses, while the one-minute load is above this. */
  readonly load: number;
  readonly help: boolean;
}

export const WALK_PORT = 7758;

export const WALK_USAGE = `Usage: npm run app:walk -- [options]

  Works through the editor at random with a real mouse and keyboard, checks it after every step, and writes report.md:
  what broke, the shortest steps that break it, and the command that repeats it.

  --minutes <n>     how long, shortening included (default 10)
  --seed <n>        the first seed (default 1); the same seed gives the same steps, and each later walk takes the next one
  --url <url>       a dev server that is already running on this machine; without it the walk starts its own
  --port <n>        port of its own server (default ${WALK_PORT.toString()})
  --replay <file>   play the steps of one fault (faults/<n>/steps.json) and say whether it still breaks
  --size <w>x<h>    window (default 1440x900)     --scheme dark|light   (default dark)
  --big             photos of 24 MP
  --vary            another window, theme and photo size with every seed (what the night run uses)
  --load <n>        wait while the one-minute load of this Mac is above this (default 40)
  --out <dir>       output folder (default .tmp/walk/<time>/); a folder with an earlier walk is added to

Exit code: 0 nothing broke, 1 something broke, 2 it could not run.`;

function whole(text: string | undefined, flag: string, low: number, high: number): number {
  const value = Number(text);
  if (text === undefined || !Number.isFinite(value) || value < low || value > high) throw new Error(`${flag} needs a number from ${low.toString()} to ${high.toString()}.`);
  return value;
}

export function parseWalkArgs(args: readonly string[]): WalkOptions {
  const options = { minutes: 10, seed: 1, url: null as string | null, port: WALK_PORT, replay: null as string | null, out: null as string | null, width: 1440, height: 900, scheme: 'dark' as 'dark' | 'light', big: false, vary: false, load: 40, help: false };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index]!;
    const value = (): string => {
      index += 1;
      const next = args[index];
      if (next === undefined || next.startsWith('--')) throw new Error(`${flag} needs a value.`);
      return next;
    };
    switch (flag) {
      case '--minutes': options.minutes = whole(value(), flag, 0.1, 1440); break;
      case '--seed': options.seed = Math.floor(whole(value(), flag, 0, 4_000_000_000)); break;
      case '--url': options.url = requireDriveUrl(value()); break;
      case '--port': options.port = Math.floor(whole(value(), flag, 1024, 65535)); break;
      case '--replay': options.replay = value(); break;
      case '--out': options.out = value(); break;
      case '--size': {
        const size = /^(\d{3,4})x(\d{3,4})$/u.exec(value());
        if (!size) throw new Error('--size needs <width>x<height>, such as 1280x720.');
        options.width = Number(size[1]);
        options.height = Number(size[2]);
        break;
      }
      case '--scheme': {
        const scheme = value();
        if (scheme !== 'dark' && scheme !== 'light') throw new Error('--scheme is dark or light.');
        options.scheme = scheme;
        break;
      }
      case '--big': options.big = true; break;
      case '--load': options.load = whole(value(), flag, 1, 1000); break;
      case '--vary': options.vary = true; break;
      case '--help': case '-h': options.help = true; break;
      default: throw new Error(`Unknown option ${flag}. --help lists them.`);
    }
  }
  return options;
}
