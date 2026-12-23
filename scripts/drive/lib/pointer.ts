// Eased, real mouse movement. Every event is a real input event (Playwright's mouse), so the app sees
// exactly what a person's pointer produces; the easing only makes a filmed take look like a hand.

/** The part of Playwright's `page.mouse` the pointer uses. */
export interface DriveMouse {
  move(x: number, y: number): Promise<void>;
  down(): Promise<void>;
  up(): Promise<void>;
}

export interface DriveClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realClock: DriveClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms))),
};

/** Ease-in-out cubic on [0, 1]. */
export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/** The intermediate points of one eased move, about one per 16 ms, at least 8; the last is the target. */
export function easedPath(from: { x: number; y: number }, to: { x: number; y: number }, ms: number): { x: number; y: number }[] {
  const steps = Math.max(8, Math.round(ms / 16));
  const points: { x: number; y: number }[] = [];
  for (let index = 1; index <= steps; index += 1) {
    const e = easeInOutCubic(index / steps);
    points.push({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e });
  }
  return points;
}

export class Pointer {
  x: number;
  y: number;

  constructor(private readonly mouse: DriveMouse, private readonly clock: DriveClock = realClock, start = { x: 720, y: 450 }) {
    this.x = start.x;
    this.y = start.y;
  }

  /** Moves to (x, y) over `ms`, paced to the wall clock. `ms` 0 jumps. */
  async to(x: number, y: number, ms = 600): Promise<void> {
    if (ms <= 0) {
      await this.mouse.move(x, y);
    } else {
      const start = this.clock.now();
      const path = easedPath({ x: this.x, y: this.y }, { x, y }, ms);
      for (let index = 0; index < path.length; index += 1) {
        const point = path[index]!;
        await this.mouse.move(point.x, point.y);
        const due = start + (ms * (index + 1)) / path.length;
        const wait = due - this.clock.now();
        if (wait > 0) await this.clock.sleep(wait);
      }
    }
    this.x = x;
    this.y = y;
  }

  async click(x: number, y: number, o: { ms?: number; double?: boolean } = {}): Promise<void> {
    await this.to(x, y, o.ms ?? 600);
    await this.clock.sleep(120);
    for (let count = 0; count < (o.double ? 2 : 1); count += 1) {
      await this.press();
      if (o.double && count === 0) await this.clock.sleep(60);
    }
    await this.clock.sleep(200);
  }

  /** One press where the pointer already is, at once: what a person's late click lands on. */
  async press(): Promise<void> {
    await this.mouse.down();
    await this.clock.sleep(60);
    await this.mouse.up();
  }

  /** Presses at the first point, moves through the rest over `ms` in all, releases at the last. */
  async drag(points: readonly { x: number; y: number }[], ms = 900): Promise<void> {
    if (points.length < 2) throw new Error('A drag needs at least two points.');
    await this.to(points[0]!.x, points[0]!.y);
    await this.mouse.down();
    const each = ms / (points.length - 1);
    for (const point of points.slice(1)) await this.to(point.x, point.y, each);
    await this.clock.sleep(80);
    await this.mouse.up();
  }
}

/**
 * Page init script for `--cursor`: draws an arrow that follows real pointer events and a ring on press.
 * Added by this script to its own browser, never by the app. Self-contained (serialised into the page).
 */
export function installDriveCursor(): void {
  const add = (): void => {
    if (!document.documentElement || document.getElementById('__drive-cursor')) return;
    const arrow = document.createElement('div');
    arrow.id = '__drive-cursor';
    arrow.style.cssText = 'position:fixed;left:0;top:0;width:22px;height:22px;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);';
    arrow.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 13.8 L10.6 20.4 L13.2 19.2 L10.2 12.8 L16.4 12.6 Z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>';
    const ring = document.createElement('div');
    ring.id = '__drive-cursor-ring';
    ring.style.cssText = 'position:fixed;left:0;top:0;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;border:2px solid rgba(255,255,255,.95);box-shadow:0 0 0 1px rgba(0,0,0,.35);z-index:2147483646;pointer-events:none;opacity:0;';
    document.documentElement.append(arrow, ring);
    const move = (event: MouseEvent): void => {
      arrow.style.transform = `translate(${(event.clientX - 3).toString()}px,${(event.clientY - 2).toString()}px)`;
      ring.style.left = `${event.clientX.toString()}px`;
      ring.style.top = `${event.clientY.toString()}px`;
    };
    addEventListener('pointermove', move, true);
    addEventListener('pointerdown', (event) => {
      move(event);
      ring.style.transition = 'none';
      ring.style.opacity = '1';
      ring.style.transform = 'scale(.6)';
      requestAnimationFrame(() => {
        ring.style.transition = 'opacity .35s, transform .35s';
        ring.style.transform = 'scale(1.1)';
        ring.style.opacity = '0';
      });
    }, true);
  };
  if (document.documentElement) add();
  else addEventListener('DOMContentLoaded', add);
}
