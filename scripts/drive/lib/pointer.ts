export interface DriveMouse {
  move(x: number, y: number): Promise<void>;
  down(options?: { clickCount?: number }): Promise<void>;
  up(options?: { clickCount?: number }): Promise<void>;
}

export interface DriveClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realClock: DriveClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms))),
};

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

export function easedPath(from: { x: number; y: number }, to: { x: number; y: number }, ms: number, steps = Math.max(8, Math.round(ms / 16))): { x: number; y: number }[] {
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
  pressedAt = 0;
  releasedAt = 0;

  constructor(private readonly mouse: DriveMouse, private readonly clock: DriveClock = realClock, start = { x: 720, y: 450 }) {
    this.x = start.x;
    this.y = start.y;
  }

  private async down(clickCount = 1): Promise<void> {
    this.pressedAt = this.clock.now();
    await this.mouse.down({ clickCount });
  }

  private async up(clickCount = 1): Promise<void> {
    await this.mouse.up({ clickCount });
    this.releasedAt = this.clock.now();
  }

  async to(x: number, y: number, ms = 600, steps?: number): Promise<void> {
    if (ms <= 0) {
      await this.mouse.move(x, y);
    } else {
      const start = this.clock.now();
      const path = easedPath({ x: this.x, y: this.y }, { x, y }, ms, steps);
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
      await this.press(count + 1);
      if (o.double && count === 0) await this.clock.sleep(60);
    }
    await this.clock.sleep(200);
  }

  async press(clickCount = 1): Promise<void> {
    await this.down(clickCount);
    await this.clock.sleep(60);
    await this.up(clickCount);
  }

  async drag(points: readonly { x: number; y: number }[], ms = 900, steps?: number): Promise<void> {
    if (points.length < 2) throw new Error('A drag needs at least two points.');
    if (this.x !== points[0]!.x || this.y !== points[0]!.y) await this.to(points[0]!.x, points[0]!.y);
    await this.down();
    const legs = points.length - 1;
    const each = steps === undefined ? undefined : Math.max(1, Math.round(steps / legs));
    for (const point of points.slice(1)) await this.to(point.x, point.y, ms / legs, each);
    await this.clock.sleep(80);
    await this.up();
  }
}

/**
 * Page init script: draws the pointer the app asked for, because a headless screencast has none. Where the app sets
 * its own cursor (`cursor: url(...) x y`, src/ui/canvas/cursors) that same picture is drawn at its hotspot; anywhere
 * else an arrow. Added by app:drive and the filming script to their own browser, never by the app. Self-contained (serialised).
 */
export function installDriveCursor(): void {
  const ARROW = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 13.8 L10.6 20.4 L13.2 19.2 L10.2 12.8 L16.4 12.6 Z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>')}`;
  const add = (): void => {
    if (!document.documentElement || document.getElementById('__drive-cursor')) return;
    const cursor = document.createElement('img');
    cursor.id = '__drive-cursor';
    cursor.alt = '';
    cursor.setAttribute('aria-hidden', 'true');
    cursor.style.cssText = 'position:fixed;left:0;top:0;max-width:none;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);';
    cursor.src = ARROW;
    const ring = document.createElement('div');
    ring.id = '__drive-cursor-ring';
    ring.style.cssText = 'position:fixed;left:0;top:0;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;border:2px solid rgba(255,255,255,.95);box-shadow:0 0 0 1px rgba(0,0,0,.4);z-index:2147483646;pointer-events:none;opacity:0;';
    document.documentElement.append(cursor, ring);
    let x = -100, y = -100, down = false;
    const draw = (): void => {
      const under = document.elementFromPoint(x, y);
      const css = under ? getComputedStyle(under).cursor : 'auto';
      const own = /^url\("([^"]+)"\)\s+([\d.]+)\s+([\d.]+)/.exec(css);
      const src = own ? own[1]! : ARROW;
      if (cursor.getAttribute('src') !== src) cursor.setAttribute('src', src);
      cursor.style.opacity = css === 'none' ? '0' : '1';
      const dx = own ? Number(own[2]) : 3, dy = own ? Number(own[3]) : 2;
      cursor.style.transform = `translate(${(x - dx).toString()}px,${(y - dy).toString()}px)`;
      ring.style.left = `${x.toString()}px`;
      ring.style.top = `${y.toString()}px`;
    };
    const move = (event: MouseEvent): void => { x = event.clientX; y = event.clientY; draw(); };
    setInterval(() => { if (!down) draw(); }, 120);
    addEventListener('pointermove', move, true);
    addEventListener('dragover', move, true);
    addEventListener('dragend', () => { down = false; }, true);
    addEventListener('pointerup', () => { down = false; }, true);
    addEventListener('pointerdown', (event) => {
      down = true;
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
