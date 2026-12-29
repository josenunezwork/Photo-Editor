import { countNoun } from '@/lib/shell/copyFormat';

export const FOUND_OUTLINES_COPY = {
  title: 'Press the Ones That Are Wrong',
  held: 'Look for missing pieces, torn edges and things that don’t belong. The look runs on the rest, and you show the product in the ones you press.',
  samples: 'Look for missing pieces, torn edges and things that don’t belong. The look is tried on up to five of the rest.',
  torn: 'May be torn',
  wrong: 'Wrong',
  tile: (title: string) => `${title}: the outline is wrong`,
  finding: 'Finding outlines…',
  marked: (count: number) => count ? `${count} marked wrong.` : '',
  coral: 'Coral frames: the photo shows no clear edge there.',
  take: (count: number, all: boolean) => count === 0 ? 'Go On' : all ? `Use All ${count}` : `Use the Other ${count}`,
  needThree: 'A look needs at least three samples.',
  close: 'Close',
  ready: (count: number, finding: boolean) => `Outlines found for ${countNoun(count, 'held photo')}${finding ? ' so far' : ''}. Nothing is ready until you have looked.`,
  check: 'Check Them Together',
  applying: (count: number) => `Applying the look to ${countNoun(count, 'photo')}…`,
  still: (count: number) => `${countNoun(count, 'photo')} still ${count === 1 ? 'needs' : 'need'} you after the look, for the reason below.`,
  notSaved: 'The outlines could not be saved on this device.',
  show: 'Show the Product…',
  sampleReady: (count: number) => `${countNoun(count, 'more photo')} ${count === 1 ? 'has' : 'have'} an outline you can check.`,
  sampleCheck: 'Check the Outlines',
} as const;
