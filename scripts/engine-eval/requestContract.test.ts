import { describe, expect, it } from 'vitest';
import { requiresOverlayTextRestoration } from '@/lib/automation/generalImage/overlayTextGuard';
import { formatGeneralImagePreservationRubric, generalImagePreservationRubric } from '@/lib/automation/generalImage/preservationRubric';
import { requestContract, type GeneralImageRequestContract } from '@/lib/automation/generalImage/requestContract';
import { ADDITIONAL_EVAL_TASKS, evalTaskSplit } from './taskSets';
import hardTasks from './tasks.json';

type Families = GeneralImageRequestContract['families'];
const square = { width: 1000, height: 1000 };
const landscape = { width: 1200, height: 900 };

const devCases: Readonly<Record<string, readonly [Families, GeneralImageRequestContract['targetSize']?]>> = {
  'T1-glass': [['glass']],
  'T2-composite': [['composite']],
  'T3-mailbox-text-02': [['overlay']],
  'T4-mailbox-text-04': [['overlay']],
  'T5-mailbox-text-39': [['overlay']],
  'T6-badge-55': [['badge']],
  'T7-badge-57': [['badge']],
  'T8-badge-65': [['badge']],
  'T9-upscale-01': [['upscale'], square],
  'T10-upscale-02': [['upscale'], square],
  'T11-recolor-92': [['recolor']],
  'T12-recolor-95': [['recolor']],
  'T13-glass-reference': [['glass']],
  'E01-blue-corner-logo': [['badge']],
  'E02-gray-corner-logo': [['badge']],
  'E03-mailbox-corner-logo': [['badge']],
  'E04-one-margin-caption': [['overlay']],
  'E05-both-margin-captions': [['overlay']],
  'E06-grommet-white': [['background', 'badge']],
  'E07-locker-bank-white': [['background']],
  'E08-square-single-locker': [['framing', 'badge'], square],
  'E09-square-locker-bank': [['framing', 'badge'], square],
  'E10-brighten-dark-blue': [[]],
  'E11-lift-gray-midtone': [[]],
  'E12-tan-locker-navy': [['recolor']],
  'E13-gray-cover-slate': [['recolor']],
  'E14-straighten-crop': [['framing'], landscape],
  'E15-ten-photo-catalogue': [['framing', 'badge'], square],
  'L-glass-easy': [['glass']],
  'L-glass-medium': [[]],
  'L-glass-hard': [['glass']],
  'L-mailbox-easy': [['surface-text']],
  'L-mailbox-medium': [['overlay']],
  'L-mailbox-hard': [['overlay']],
  'L-grounding-easy': [['composite']],
  'L-grounding-medium': [['composite']],
  'L-grounding-hard': [['composite']],
  'F01-corner-specks': [['badge']],
  'F02-less-dark-navy': [['recolor']],
  'F03-left-edge-smudge': [['overlay']],
  'H01': [[]],
  'H02': [[]],
  'H03': [['surface-text']],
  'H04': [['overlay']],
  'H05': [['badge']],
  'H06': [['upscale'], square],
  'H07': [['recolor']],
  'H08': [['composite']],
  'H09': [['background']],
  'H10': [['framing', 'badge'], square],
};

const compounds: readonly {
  goal: string;
  directions?: readonly string[];
  families: Families;
  size?: GeneralImageRequestContract['targetSize'];
  protected?: readonly string[];
}[] = [
  { goal: 'Crop to 1200 × 900 without upscaling and keep both people in view.', families: ['framing'], size: landscape, protected: ['both people in view'] },
  { goal: 'Frame the chair at 1000x1000 and erase the logo in the corner.', families: ['framing', 'badge'], size: square },
  { goal: 'Fit the stool into 1200 x 900 px without changing its proportions.', families: ['framing'], size: landscape, protected: ['its proportions'] },
  { goal: 'Recolor the bench green and crop to 1200 × 900.', families: ['framing', 'recolor'], size: landscape },
  { goal: 'Replace the busy background with white and remove the caption.', families: ['background'] },
  { goal: 'Remove the caption first. Later replace the background with blue.', families: ['background'] },
  { goal: 'Remove the caption from the white backdrop, and preserve the logo.', families: ['overlay'], protected: ['the logo'] },
  { goal: 'Replace the backdrop with white. Keep the original caption and logo.', families: ['background'], protected: ['the original caption and logo'] },
  { goal: 'Put the brass lamp on a plain white background and recolor its shade green.', families: ['background', 'recolor'] },
  { goal: 'Erase the watermark and the badge. Keep the lettering on the product.', families: ['badge', 'overlay'], protected: ['the lettering on the product'] },
  { goal: 'Erase the etched lettering from the nameplate and repaint the rail.', families: ['surface-text', 'recolor'] },
  { goal: 'Erase the overlay and remove the text from the product panel.', families: ['overlay', 'surface-text'] },
  { goal: 'Make the items behind the glass look real; add contact shadows where the cabinet meets the floor.', families: ['glass', 'composite'] },
  { goal: 'Add a contact shadow.', directions: ['Keep the person’s face unchanged.'], families: ['composite'], protected: ['the person’s face unchanged'] },
  { goal: 'Uplift the exposure. Keep the original 1000 × 1000 crop unchanged.', families: [], protected: ['the original 1000 × 1000 crop unchanged'] },
  { goal: 'Upscale the photo to 1200 × 900 and preserve the edge detail.', families: ['upscale'], size: landscape, protected: ['the edge detail'] },
  { goal: 'Crop the portrait and upscale it to 1200 × 900.', families: ['framing', 'upscale'], size: landscape },
  { goal: 'Fit the entire chair onto a 1000 × 1000 canvas.', directions: ['Use 1200 × 900 instead.', 'Preserve the woven seat.'], families: ['framing'], size: landscape, protected: ['the woven seat'] },
  { goal: 'Remove the red watermark.', directions: ['Replace the background with a neutral gray.'], families: ['background'] },
  { goal: 'Replace the background with gray. Remove the caption.', directions: ['Actually, keep the background as is.'], families: ['overlay'], protected: ['the background as is'] },
];

describe('image engine request contract', () => {
  const dev = [
    ...hardTasks.tasks.map(task => ({ id: task.id, prompt: task.prompt, followup: undefined })),
    ...ADDITIONAL_EVAL_TASKS.filter(task => evalTaskSplit(task) === 'dev'),
  ];

  it('has an expected contract for every dev task', () => {
    expect(Object.keys(devCases).sort()).toEqual(dev.map(task => task.id).sort());
  });

  it.each(dev)('classifies $id from the person’s instructions', task => {
    const [families, targetSize = null] = devCases[task.id]!;
    const contract = task.followup
      ? requestContract(task.followup.originalGoal, [task.prompt]) : requestContract(task.prompt);
    expect(contract).toMatchObject({ families, targetSize, replacesBackground: families.includes('background') });
    expect(requiresOverlayTextRestoration(contract)).toBe(families.includes('overlay'));
  });

  it.each(compounds)('keeps the scope of “$goal”', task => {
    const contract = requestContract(task.goal, task.directions);
    expect(contract).toEqual({
      families: task.families, targetSize: task.size ?? null,
      replacesBackground: task.families.includes('background'), protected: task.protected ?? [],
    });
  });

  it('fits multiple edit families in the critic wire while keeping measured check IDs and explicit protections', () => {
    const contract = requestContract('Remove the watermark, recolor the chair red and crop to 1200 × 900. Keep the brass screws.');
    const checks = generalImagePreservationRubric(contract);
    const guidance = formatGeneralImagePreservationRubric(checks, contract.protected);
    expect(checks.length).toBeLessThanOrEqual(4);
    expect(checks.map(check => check.id)).toEqual(expect.arrayContaining(['finish', 'product-faithful']));
    for (const evidence of ['1200 × 900 px', 'overlay is gone', 'requested finish', 'brass screws']) {
      expect(guidance).toContain(evidence);
    }
  });
});
