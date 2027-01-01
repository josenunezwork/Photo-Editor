// macOS looks at every library of a new Python before it runs one for the first time, and that takes seconds. So the app runs one small cell of its own once
// after it was installed, when nobody is at the Mac, at the lowest priority and not in Low Power Mode. It opens no photo and tells nobody anything.

import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { deskEnv, lacksDesk, lockedPython, type LockedPython } from '../scripts/pydesk/lockedPython';
import { runOneCell } from '../scripts/pydesk/lockTried';

/** Every library that a program is told of, once. */
export const EVERY_LIBRARY = `
from PIL import Image, ImageCms, ImageDraw, ImageFont
from psd_tools import PSDImage
from scipy import interpolate, ndimage, optimize, signal
from scipy.sparse import linalg
img = np.zeros((60, 90, 4), np.uint8); img[..., 3] = 255; img[10:40, 20:50, 0] = 200
soft = cv2.GaussianBlur(img, (0, 0), 2)
many = ndimage.label(soft[..., 0] > 100)[1]
PSDImage.frompil(Image.fromarray(img).convert('RGB')).save('one.psd')
cg.save(soft, 'one.png')
print(many, np.asarray(Image.open('one.png')).shape, PSDImage.open('one.psd').size)`;
export const EVERY_LIBRARY_SAYS = '1 (60, 90, 4) (90, 60)';

const LOOK_MS = 20_000, QUIET_S = 30, MOST_MS = 300_000;

export interface WarmDeps {
  /** The app's data folder: `python-ready.json` there says which Python was started. */
  readonly dataFolder: string;
  /** Seconds since somebody last touched the Mac. */
  readonly quietFor: () => number;
  readonly isLowPower: () => Promise<boolean>;
  /** Which Python this is: another after an install or an update. */
  readonly stamp: () => string;
  readonly start: () => Promise<boolean>;
}

const isLowPower = (): Promise<boolean> => new Promise((done) => { execFile('/usr/bin/pmset', ['-g'], (error, said) => { done(error !== null || /lowpowermode\s+1/u.test(said)); }); });

function stampOf(): string {
  const python = nodePath.join(deskEnv(), 'bin/python'), { ctimeMs, ino } = statSync(python);
  return `${python} ${String(ino)} ${String(ctimeMs)}`;
}

/** In the background class of macOS: the slow cores, and the disk only when nobody else wants it. */
export const quietly = (how: LockedPython): LockedPython => ({ ...how, command: '/usr/sbin/taskpolicy', args: ['-b', how.command, ...how.args] });

async function startOnce(): Promise<boolean> {
  const folder = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'desk-warm-')));
  try {
    mkdirSync(nodePath.join(folder, 'work/.tmp'), { recursive: true });
    return (await runOneCell(quietly(lockedPython(folder)), EVERY_LIBRARY, MOST_MS)).ok;
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

export const electronWarmDeps = (dataFolder: string, quietFor: () => number): WarmDeps => ({ dataFolder, quietFor, isLowPower, stamp: stampOf, start: startOnce });

/** Looks now and then whether nobody is at the Mac, and starts the Python once. One that fails is left until the app is opened again. */
export function warmPythonWhenQuiet({ dataFolder, isLowPower: isSaving, quietFor, stamp, start }: WarmDeps): void {
  const file = nodePath.join(dataFolder, 'python-ready.json');
  const isWarm = (): boolean => { try { return (JSON.parse(readFileSync(file, 'utf8')) as { stamp?: unknown }).stamp === stamp(); } catch { return false; } };
  if (isWarm()) return;
  let isAsking = false;
  const timer = setInterval(() => {
    if (isAsking || quietFor() < QUIET_S) return;
    isAsking = true;
    void isSaving().then(async (saves) => {
      if (saves) { isAsking = false; return; }
      clearInterval(timer);
      if (await start()) writeFileSync(file, JSON.stringify({ stamp: stamp() }));
    }).catch(() => { clearInterval(timer); });
  }, LOOK_MS);
  timer.unref();
}

/** Only the packaged app carries a Python that macOS has not seen. */
export const hasOwnPython = (isPackaged: boolean): boolean => isPackaged && lacksDesk() === null;
