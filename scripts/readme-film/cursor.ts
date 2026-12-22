/**
 * Page init script: draws the pointer the app asked for, because a headless screencast has none. Where the app sets
 * its own cursor (`cursor: url(...) x y`, src/ui/canvas/cursors) that same picture is drawn at its hotspot; anywhere
 * else an arrow. Added by the filming script to its own browser, never by the app. Self-contained (serialised).
 */
export function installFilmCursor(): void {
  const ARROW = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 13.8 L10.6 20.4 L13.2 19.2 L10.2 12.8 L16.4 12.6 Z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>')}`;
  const add = (): void => {
    if (!document.documentElement || document.getElementById('__film-cursor')) return;
    const cursor = document.createElement('img');
    cursor.id = '__film-cursor';
    cursor.alt = '';
    cursor.setAttribute('aria-hidden', 'true');
    cursor.style.cssText = 'position:fixed;left:0;top:0;max-width:none;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);';
    cursor.src = ARROW;
    const ring = document.createElement('div');
    ring.id = '__film-cursor-ring';
    ring.style.cssText = 'position:fixed;left:0;top:0;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;border:2px solid rgba(255,255,255,.95);box-shadow:0 0 0 1px rgba(0,0,0,.4);z-index:2147483646;pointer-events:none;opacity:0;';
    document.documentElement.append(cursor, ring);
    let x = -100, y = -100, down = false;
    const draw = (): void => {
      const under = document.elementFromPoint(x, y);
      const css = under ? getComputedStyle(under).cursor : 'auto';
      const own = /^url\("([^"]+)"\)\s+([\d.]+)\s+([\d.]+)/.exec(css);
      const src = own ? own[1]! : ARROW;
      if (cursor.getAttribute('src') !== src) cursor.setAttribute('src', src);
      // `cursor: none` means the app draws its own (a brush ring), so nothing goes on top of it.
      cursor.style.opacity = css === 'none' ? '0' : '1';
      const dx = own ? Number(own[2]) : 3, dy = own ? Number(own[3]) : 2;
      cursor.style.transform = `translate(${(x - dx).toString()}px,${(y - dy).toString()}px)`;
      ring.style.left = `${x.toString()}px`;
      ring.style.top = `${y.toString()}px`;
    };
    const move = (event: PointerEvent): void => { x = event.clientX; y = event.clientY; draw(); };
    // A tool change by key swaps the cursor without a pointer move, so it is looked at between moves too.
    setInterval(() => { if (!down) draw(); }, 120);
    addEventListener('pointermove', move, true);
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
