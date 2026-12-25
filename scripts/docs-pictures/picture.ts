// What a picture of the manual is: how the app gets there, and which part of the page is seen.
import type { Segment, View } from '../readme-film/cut';
import type { Stage } from '../readme-film/stage';
import { TAKES } from '../readme-film/takes';
import { ASIDE, openTile } from '../readme-film/takes/hand';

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
  /** Pictures a second; 15 when left out. */
  readonly fps?: number;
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

/** Opens a demo photo with a tool in hand and no hints about it. With a title it comes out of a project under that name. */
export async function openWith(stage: Stage, photo: string, tool: string, title?: string): Promise<void> {
  if (title === undefined) {
    await stage.openPhoto(photo);
  } else {
    await stage.photoProject({ name: 'Photos', photos: [[photo, title]] });
    await openTile(stage, title);
    await stage.goto('editor', { ask: 'closed', workspace: 'pro' });
  }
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

/** Empty ground on the project screens; what is the status bar in the editor has tips there. */
export const HUB_ASIDE = { x: 90, y: 500 } as const;

/** Lets the work end and takes away what only setting up left on screen. */
export async function settle(stage: Stage, aside: { readonly x: number; readonly y: number } = ASIDE): Promise<void> {
  await stage.idle();
  await stage.hover(aside, 0);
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
