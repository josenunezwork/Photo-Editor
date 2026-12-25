// What a picture of the manual is: how the app gets there, and which part of the page is seen.
import type { Segment, View } from '../readme-film/cut';
import type { Stage } from '../readme-film/stage';
import { TAKES } from '../readme-film/takes';
import { ASIDE } from '../readme-film/takes/hand';

interface Shown {
  /** Copies the on-device models into the browser first; what finds, cuts out or marks something needs it. */
  readonly models?: true;
  /** Runs off camera and leaves the app as the picture shows it, or as the clip begins. */
  readonly prepare: (stage: Stage) => Promise<void>;
}

export interface Still extends Shown {
  /** The part of the page that is seen. Come close: one picture shows one thing. */
  readonly view: View;
  /** Something is held open or half done: the pointer stays where `prepare` left it and is seen. */
  readonly held?: true;
  /** Numbers for a page that explains the parts one by one, in page points. */
  readonly numbers?: readonly { readonly x: number; readonly y: number }[];
}

export interface Clip extends Shown {
  readonly play: (stage: Stage) => Promise<void>;
  readonly segments: readonly Omit<Segment, 'take'>[];
}

export type Picture = Still | Clip;

/** Plays one of the README's takes up to a mark in it and leaves the app there. */
export async function playTo(stage: Stage, name: string, label: string): Promise<void> {
  const take = TAKES[name]!;
  await take.prepare(stage);
  const reached = new Error(`Take "${name}" is at "${label}".`);
  stage.mark = (mark) => (mark === label ? Promise.reject(reached) : Promise.resolve());
  try {
    await take.play(stage);
  } catch (error) {
    if (error === reached) return;
    throw error;
  }
  throw new Error(`Take "${name}" has no mark "${label}".`);
}

/** Opens a demo photo with a tool in hand and no hints about it. */
export async function openWith(stage: Stage, photo: string, tool: string): Promise<void> {
  await stage.openPhoto(photo);
  await stage.idle();
  // A hint comes with the first change of tool; "Hints off" ends them all.
  await stage.key(tool === 'h' ? 'v' : 'h');
  await stage.pause(300);
  await stage.key(tool);
  await stage.pause(400);
  const hints = stage.role('button', 'Hints off');
  if (await hints.isVisible()) await stage.click(hints, 0);
  await stage.page.getByText('Hints are off').waitFor({ state: 'hidden' });
}

/** Switches a menu entry that carries a tick, such as Window > All Panels. */
export async function toggle(stage: Stage, menuName: string, entry: RegExp): Promise<void> {
  await stage.click(stage.role('menuitem', menuName), 0);
  await stage.pause(300);
  await stage.click(stage.role('menuitemcheckbox', entry), 0);
  await stage.pause(800);
}

/** Lets the work end and takes away what only setting up left on screen. */
export async function settle(stage: Stage): Promise<void> {
  await stage.idle();
  await stage.hover(ASIDE, 0);
  await stage.tidy();
}

export async function addAdjustment(stage: Stage, kind: string): Promise<void> {
  await stage.click(stage.role('button', 'New adjustment layer'), 0);
  await stage.click(stage.role('menuitem', kind), 0);
  await stage.pause(700);
}

/** Pulls points of the open curve, given as shares of its square from the top left. */
export async function bendCurve(stage: Stage, pulls: readonly { readonly from: readonly [number, number]; readonly to: readonly [number, number] }[]): Promise<void> {
  const curve = await stage.box(stage.page.getByLabel('Curve editor'));
  const at = ([x, y]: readonly [number, number]) => ({ x: curve.x + curve.width * x, y: curve.y + curve.height * y });
  for (const { from, to } of pulls) await stage.drag([at(from), at(to)], 300);
  await stage.pause(400);
}
