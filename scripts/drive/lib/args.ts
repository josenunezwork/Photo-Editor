// Command-line arguments for `npm run app:drive -- <scenario> [options]`. Pure.
import { parseAllowHost, refuseHeldOutPath, requireDriveUrl } from './guards';

export interface DriveOptions {
  /** A scenario name under scripts/drive/scenarios, or a path to a scenario .json file. */
  readonly scenario: string | null;
  readonly url: string | null;
  readonly serve: 'dev' | null;
  readonly out: string | null;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly scheme: 'dark' | 'light';
  readonly profile: string | null;
  readonly cursor: boolean;
  readonly headed: boolean;
  /** `chrome`: the installed Google Chrome; `chromium`: Playwright's own build (needs \`npx playwright install chromium\`). */
  readonly browser: 'chrome' | 'chromium';
  /** Hosts outside this machine the app may reach, added to the scenario's own `allowHosts`. */
  readonly allowHosts: readonly string[];
  readonly list: boolean;
  readonly help: boolean;
}

export const DRIVE_USAGE = `Usage: npm run app:drive -- <scenario> (--url http://127.0.0.1:<port>/ | --serve dev) [options]

  <scenario>          a name in scripts/drive/scenarios (e.g. project-grid) or a path to a scenario .json
  --url <url>         a running app on this machine with the driver (a dev server or a VITE_GIMPSHOP_DRIVER=true build)
  --serve dev         start a Vite dev server on a free 127.0.0.1 port for this run and stop it afterwards
  --out <dir>         output folder (default .tmp/drive/<scenario>-<time>/); never under .artifacts/
  --size <w>x<h>      viewport in CSS pixels (default 1440x900)
  --scale <n>         device scale factor, 1 to 3 (default 2)
  --scheme dark|light colour scheme (default dark)
  --profile <dir>     reuse a browser profile (keeps cached models); stale service workers and shell caches are cleared
  --cursor            draw a pointer that follows the real mouse (added by this script, never by the app)
  --headed            show the browser window
  --browser chrome|chromium  the installed Google Chrome (default) or Playwright's Chromium
  --allow-host <host> let the app reach this one host (exact name, repeatable). Every other request that would
                      leave this machine is blocked and fails the run
  --list              list the scenarios
  --help              this text`;

function value(argv: readonly string[], index: number, flag: string): string {
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('--')) throw new Error(`${flag} needs a value.`);
  return next;
}

export function parseSize(raw: string): { width: number; height: number } {
  const match = /^(\d{3,4})x(\d{3,4})$/u.exec(raw);
  if (!match) throw new Error(`--size needs <width>x<height>, e.g. 1440x900 (got "${raw}").`);
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width < 320 || height < 320 || width > 3840 || height > 2160) throw new Error('--size must be between 320x320 and 3840x2160.');
  return { width, height };
}

export function parseScale(raw: string): number {
  const scale = Number(raw);
  if (!Number.isFinite(scale) || scale < 1 || scale > 3) throw new Error(`--scale needs a number from 1 to 3 (got "${raw}").`);
  return scale;
}

export function parseDriveArgs(argv: readonly string[]): DriveOptions {
  let scenario = null as string | null;
  let url = null as string | null;
  let serve = null as 'dev' | null;
  let out = null as string | null;
  let size = { width: 1440, height: 900 };
  let scale = 2;
  let scheme: 'dark' | 'light' = 'dark';
  let profile = null as string | null;
  let cursor = false;
  let headed = false;
  let browser: 'chrome' | 'chromium' = 'chrome';
  const allowHosts: string[] = [];
  let list = false;
  let help = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    switch (arg) {
      case '--url':
        url = requireDriveUrl(value(argv, index, arg));
        index += 1;
        break;
      case '--serve': {
        const mode = value(argv, index, arg);
        if (mode !== 'dev') throw new Error('--serve only supports "dev" (a build needs VITE_GIMPSHOP_DRIVER=true; serve it yourself and pass --url).');
        serve = 'dev';
        index += 1;
        break;
      }
      case '--out':
        out = refuseHeldOutPath(value(argv, index, arg), '--out');
        index += 1;
        break;
      case '--size':
        size = parseSize(value(argv, index, arg));
        index += 1;
        break;
      case '--scale':
        scale = parseScale(value(argv, index, arg));
        index += 1;
        break;
      case '--scheme': {
        const next = value(argv, index, arg);
        if (next !== 'dark' && next !== 'light') throw new Error('--scheme needs dark or light.');
        scheme = next;
        index += 1;
        break;
      }
      case '--profile':
        profile = refuseHeldOutPath(value(argv, index, arg), '--profile');
        index += 1;
        break;
      case '--cursor':
        cursor = true;
        break;
      case '--headed':
        headed = true;
        break;
      case '--browser': {
        const next = value(argv, index, arg);
        if (next !== 'chrome' && next !== 'chromium') throw new Error('--browser needs chrome or chromium.');
        browser = next;
        index += 1;
        break;
      }
      case '--allow-host':
        allowHosts.push(parseAllowHost(value(argv, index, arg)));
        index += 1;
        break;
      case '--list':
        list = true;
        break;
      case '--help':
      case '-h':
        help = true;
        break;
      default:
        if (arg.startsWith('-')) throw new Error(`Unknown option ${arg}.\n\n${DRIVE_USAGE}`);
        if (scenario !== null) throw new Error(`One scenario per run (got "${scenario}" and "${arg}").`);
        scenario = refuseHeldOutPath(arg, 'scenario');
    }
  }
  if (!help && !list) {
    if (scenario === null) throw new Error(`Name a scenario.\n\n${DRIVE_USAGE}`);
    if (url !== null && serve !== null) throw new Error('Pass --url or --serve dev, not both.');
    if (url === null && serve === null) throw new Error('Pass --url http://127.0.0.1:<port>/ (an app with the driver) or --serve dev.');
  }
  return { scenario, url, serve, out, width: size.width, height: size.height, scale, scheme, profile, cursor, headed, browser, allowHosts, list, help };
}
