import type { Stage } from '../stage';

/**
 * The project "Spring collection", the same wherever the README shows it: products on plain grounds, the most colorful four
 * first, because its card shows those, and like shapes apart. Make Shop-Ready finishes all but the white sneaker on white,
 * which it leaves as it was, with the reason. Each of their files says that an image model made it; the README says so, too.
 */
export const SPRING = [
  ['sample-product-shoe', 'Coral runner'], ['sample-product-bowl', 'Clay bowl'], ['sample-product-lamp', 'Linen lamp'],
  ['cat-sneaker', 'White sneaker'], ['sample-product-vase', 'Bottle vase'],
] as const;

export const ASIDE = { x: 300, y: 790 } as const;

/** The line of advice under the tab bar comes with a change of tool. Put it away for good before the film. */
export async function noHints(s: Stage): Promise<void> {
  await s.key('h');
  await s.click(s.role('button', 'Hints off'), 0);
  await s.page.getByText('Hints are off').waitFor({ state: 'hidden' });
  await s.key('v');
}

export async function menu(s: Stage, name: string, item: RegExp): Promise<void> {
  await s.click(s.role('menuitem', name));
  await s.pause(450);
  await s.click(s.role('menuitem', item), 700, { fx: 0.2 });
}

export async function setField(s: Stage, label: string | RegExp, value: number): Promise<void> {
  await s.page.getByLabel(label, typeof label === 'string' ? { exact: true } : {}).last().click({ clickCount: 3 });
  await s.type(value.toString(), 0);
  await s.key('Enter');
  await s.pause(250);
}

export async function openTile(s: Stage, name: string): Promise<void> {
  await s.role('button', name).dblclick();
  await s.anchor('editor-document-ready').waitFor();
  await s.idle();
}
