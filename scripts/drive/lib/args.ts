// Command-line arguments for `npm run app:drive -- <scenario> [options]`. Pure.
import { parseAllowHost, refuseHeldOutPath, requireDriveUrl } from './guards';

export interface DriveOptions {
  /** A scenario name under scripts/drive/scenarios, or a path to a scenario .json file or a script (.ts, .mjs). */
  readonly scenario: string | null;
  readonly url: string | null;
  /** The app without the change: the same steps run there first, and the pictures are paired on one sheet. */
  readonly beforeUrl: string | null;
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

  <scenario>          a name (--list), or a path to your own .json steps or .ts script, anywhere on this machine
  --url <url>         a running app on this machine with the driver (a dev server or a VITE_GIMPSHOP_DRIVER=true build)
  --before-url <url>  the app without your change: the same steps run on both, paired on before-after.png
  --serve dev         start a dev server for this run and stop it afterwards
  --out <dir>         output folder (default .tmp/drive/<scenario>-<time>/); never under .artifacts/
  --size <w>x<h>      window in CSS pixels (default 1440x900)     --scale <n>  pixels per CSS pixel, 1 to 3 (default 2)
  --scheme dark|light (default dark)                              --cursor     draw the pointer in every picture; it is
                      drawn anyway when the steps hover, drag, film a strip or record, and for a script
  --headed            show the browser window                     --browser chrome|chromium  (default chrome)
  --profile <dir>     reuse a browser profile (keeps cached models)
  --allow-host <host> let the app reach this one host (repeatable); any other outside request fails the run

Five to copy (the steps are scripts/drive/scenarios/<name>.json; copy one, change it, pass its path):
  npm run app:drive -- example-slider-strip --url http://localhost:5173/    a slider drag, 8 frames in one picture
  npm run app:drive -- example-panel-themes --url http://localhost:5173/    one panel, dark and light
  npm run app:drive -- example-menu-open --url http://localhost:5173/       a menu opening, and its picture
  npm run app:drive -- example-panel-themes --url http://localhost:5173/ --before-url http://localhost:5174/
  npm run app:drive -- example-two-sizes --url http://localhost:5173/       the whole window at 1440x900 and 1280x720

Steps for looking (all steps: docs/agents/driving-the-app.md). A target is role + name, testId, anchor or photo:
  { "step": "drag", "role": "slider", "name": "Exposure", "slide": 0.8, "steps": 30, "ms": 900 }
  { "step": "drag", "role": "separator", "name": "Resize panel dock", "exact": false, "by": [-80, 0] }
  { "step": "drag", "role": "row", "name": "sky", "to": { "role": "row", "name": "scene", "at": [0.5, 0.9] } }
  { "step": "shot", "name": "layers", "of": { "role": "region", "name": "Layers" }, "margin": 12, "scale": 1 }
  "of" also takes { "testId": "..." } or { "box": [x, y, width, height] }; "views" takes "of", "margin" and "only".
  "strip": { "name": "x", "frames": 8, "ms": 400, "of": {...} } on a drag, click, hover or key films that movement.

Your own script, kept anywhere: npm run app:drive -- ~/private/look.ts --url http://localhost:5173/
  // page is Playwright's page; play runs any step above; both runs of --before-url run the script.
  export default async ({ page, play }) => {
    await play({ step: 'seed', seed: 'openImage', file: 'samples/scene.png' });
    await play({ step: 'goto', screen: 'editor', workspace: 'pro', ask: 'closed' });
    await play({ step: 'idle' });
    await page.getByRole('row', { name: 'scene' }).click({ button: 'right' });
    await play({ step: 'shot', name: 'row-menu', of: { role: 'menu' }, margin: 16 });
  };`;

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
  let beforeUrl = null as string | null;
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
      case '--before-url':
        beforeUrl = requireDriveUrl(value(argv, index, arg), arg);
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
    if (beforeUrl !== null && url === null) throw new Error('--before-url needs --url: both apps must be running.');
    if (beforeUrl !== null && beforeUrl === url) throw new Error('--before-url and --url are the same app.');
  }
  return { scenario, url, beforeUrl, serve, out, width: size.width, height: size.height, scale, scheme, profile, cursor, headed, browser, allowHosts, list, help };
}
