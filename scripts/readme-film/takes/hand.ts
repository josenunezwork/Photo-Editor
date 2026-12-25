// Moves several takes share.
import type { Stage } from '../stage';

/**
 * The project "Spring collection", the same wherever the README shows it: products on plain grounds, the most colorful four
 * first, because its card shows those, and like shapes apart.
 */
export const SPRING = [
  ['coral-shoe', 'Coral runner'], ['cat-mug', 'Speckled mug'], ['navy-backpack', 'Navy backpack'], ['clay-mug', 'Clay mug'],
  ['cat-sneaker', 'White sneaker'], ['cat-vase', 'Ribbed vase'], ['cream-headphones', 'Cream headphones'], ['ribbed-vase', 'Bottle vase'],
] as const;

/** On the status bar: here the pointer covers nothing and brings up no tip. */
export const ASIDE = { x: 300, y: 790 } as const;

export async function menu(s: Stage, name: string, item: RegExp): Promise<void> {
  await s.click(s.role('menuitem', name));
  await s.pause(450);
  await s.click(s.role('menuitem', item), 700, { fx: 0.2 });
}

/** Runs a command by name through Search Commands, off camera. */
export async function command(s: Stage, name: string): Promise<void> {
  await s.key('Meta+k');
  await s.pause(350);
  await s.type(name, 8);
  await s.pause(500);
  await s.click(s.role('option', new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)), 0);
  await s.pause(500);
}

export const suggestedLookButton = (s: Stage) => s.role('button', /^Use This Look on All/);

export async function suggestedLookReady(s: Stage): Promise<void> {
  await suggestedLookButton(s).waitFor({ timeout: 60_000 });
  for (let wait = 0; wait < 600 && !(await suggestedLookButton(s).isEnabled()); wait += 1) await s.pause(100);
}

/** Opens a photo from the project that is on screen. */
export async function openTile(s: Stage, name: string): Promise<void> {
  await s.role('button', name).dblclick();
  await s.anchor('editor-document-ready').waitFor();
  await s.idle();
}
