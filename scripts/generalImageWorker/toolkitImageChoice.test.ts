import { describe, expect, it } from 'vitest';

import { GENERAL_IMAGE_DOCKER_IMAGE } from './dockerRunner';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION } from './pythonToolContext';
import { chooseToolkitImage, GENERAL_IMAGE_TOOLKIT_REPOSITORY, localToolkitImages, type LocalToolkitImage } from './toolkitImageChoice';

const LAMA = GENERAL_IMAGE_INPAINT_HELPER_REVISION;
const repo = (tag: string) => `${GENERAL_IMAGE_TOOLKIT_REPOSITORY}:${tag}`;
const image = (reference: string, created: string, inpaintLabel?: string): LocalToolkitImage => ({ reference, created, ...(inpaintLabel ? { inpaintLabel } : {}) });
const v1 = image(repo('experimental-toolkit-v1'), '2026-11-01T10:00:00Z');
const v3lama = image(repo('experimental-toolkit-v3-lama'), '2026-11-28T10:00:00Z', LAMA);

describe('toolkit image choice', () => {
  it('keeps an explicit command-line image verbatim, and warns when it lacks LaMa while a LaMa image is installed', () => {
    const choice = chooseToolkitImage({ commandLineImage: v1.reference, configuredImage: v1.reference, localImages: [v1, v3lama] });
    expect(choice).toMatchObject({ image: v1.reference, from: 'command line', lama: false, autoSelected: false });
    expect(choice.warning).toContain('no local LaMa inpainting');
    expect(choice.warning).toContain(v3lama.reference);
    const lamaFlag = chooseToolkitImage({ commandLineImage: v3lama.reference, configuredImage: v3lama.reference, localImages: [v1, v3lama] });
    expect(lamaFlag).toMatchObject({ image: v3lama.reference, from: 'command line', lama: true, warning: null, note: null });
    // A foreign image named on the command line is honoured too; only the automatic choice is limited to our repository.
    const foreign = chooseToolkitImage({ commandLineImage: 'toolkit:1', configuredImage: 'toolkit:1', localImages: [v3lama] });
    expect(foreign).toMatchObject({ image: 'toolkit:1', from: 'command line', autoSelected: false });
  });

  it('prefers a local LaMa image over a saved image without LaMa, and says so', () => {
    const choice = chooseToolkitImage({ commandLineImage: null, configuredImage: v1.reference, localImages: [v1, v3lama] });
    expect(choice).toMatchObject({ image: v3lama.reference, from: 'newest local LaMa image', lama: true, autoSelected: true, warning: null });
    expect(choice.note).toContain(v1.reference);
    expect(choice.note).toContain('--docker-image');
    // The default image is replaced the same way when nothing is saved.
    const fromDefault = chooseToolkitImage({ commandLineImage: null, configuredImage: null, localImages: [v3lama] });
    expect(fromDefault).toMatchObject({ image: v3lama.reference, autoSelected: true });
    expect(fromDefault.note).toContain(GENERAL_IMAGE_DOCKER_IMAGE);
  });

  it('keeps a saved image that already has LaMa, even when a newer LaMa image exists', () => {
    const newer = image(repo('experimental-toolkit-v4-lama'), '2026-12-05T10:00:00Z', LAMA);
    expect(chooseToolkitImage({ commandLineImage: null, configuredImage: v3lama.reference, localImages: [v1, v3lama, newer] }))
      .toMatchObject({ image: v3lama.reference, from: 'saved settings', lama: true, autoSelected: false, warning: null, note: null });
  });

  it('keeps the saved or default image with a warning when no LaMa image is installed', () => {
    const saved = chooseToolkitImage({ commandLineImage: null, configuredImage: v1.reference, localImages: [v1] });
    expect(saved).toMatchObject({ image: v1.reference, from: 'saved settings', lama: false, autoSelected: false, note: null });
    expect(saved.warning).toContain('no local LaMa inpainting');
    const fallback = chooseToolkitImage({ commandLineImage: null, configuredImage: null, localImages: [] });
    expect(fallback).toMatchObject({ image: GENERAL_IMAGE_DOCKER_IMAGE, from: 'default', lama: false, autoSelected: false });
    expect(fallback.warning).toContain('no local LaMa inpainting');
  });

  it('uses the newest installed image of our repository when nothing is named and the default is not installed', () => {
    const v2 = image(repo('experimental-toolkit-v2'), '2026-11-20T10:00:00Z');
    const foreign = image('gimpshop/general-image-worker-fork:new', '2026-12-06T10:00:00Z');
    const choice = chooseToolkitImage({ commandLineImage: null, configuredImage: null, localImages: [v1, v2, foreign] });
    expect(choice).toMatchObject({ image: v2.reference, from: 'newest local image', lama: false, autoSelected: true });
    expect(choice.note).toContain(GENERAL_IMAGE_DOCKER_IMAGE);
    expect(choice.warning).toContain('npm run engine:setup-fill');
    // The default image, a saved name and a command-line name are never replaced by it.
    const byDefault = image(GENERAL_IMAGE_DOCKER_IMAGE, '2026-10-01T10:00:00Z');
    expect(chooseToolkitImage({ commandLineImage: null, configuredImage: null, localImages: [byDefault, v2] })).toMatchObject({ image: byDefault.reference, autoSelected: false, note: null });
    expect(chooseToolkitImage({ commandLineImage: null, configuredImage: repo('gone'), localImages: [v2] })).toMatchObject({ image: repo('gone'), autoSelected: false });
  });

  it('never picks an image from another repository, an untagged image, or a near-miss label', () => {
    const localImages = [
      v1,
      image('evil/general-image-worker:lama', '2026-12-06T10:00:00Z', LAMA),
      image('gimpshop/general-image-worker-fork:lama', '2026-12-06T10:00:00Z', LAMA),
      image('registry.example/gimpshop/general-image-worker:lama', '2026-12-06T10:00:00Z', LAMA),
      image(repo('<none>'), '2026-12-06T10:00:00Z', LAMA),
      image(repo('lama-experimental'), '2026-12-06T10:00:00Z', 'lama-experimental'),
      image(repo('lama-v2'), '2026-12-06T10:00:00Z', `${LAMA}-v2`),
    ];
    const choice = chooseToolkitImage({ commandLineImage: null, configuredImage: v1.reference, localImages });
    expect(choice).toMatchObject({ image: v1.reference, autoSelected: false, lama: false });
    expect(choice.warning).toContain('no local LaMa inpainting');
  });

  it('picks the newest qualified image, ties broken by name', () => {
    const older = image(repo('lama-a'), '2026-11-20T10:00:00Z', LAMA);
    const newest = image(repo('lama-b'), '2026-12-01T10:00:00.5Z', LAMA);
    const newerWithoutLama = image(repo('plain'), '2026-12-06T10:00:00Z');
    const pick = (localImages: readonly LocalToolkitImage[]) => chooseToolkitImage({ commandLineImage: null, configuredImage: v1.reference, localImages }).image;
    expect(pick([v1, older, newest, newerWithoutLama])).toBe(newest.reference);
    expect(pick([v1, newest, older])).toBe(newest.reference);
    const twin = image(repo('lama-c'), newest.created, LAMA);
    expect(pick([v1, newest, twin])).toBe(twin.reference);
    expect(pick([v1, twin, newest])).toBe(twin.reference);
  });
});

describe('local toolkit images', () => {
  it('lists only our repository and reads each image’s creation time and label in one inspection', async () => {
    const calls: string[][] = [];
    const command = async (_file: string, args: readonly string[]) => {
      calls.push([...args]);
      if (args.includes('ls')) return `${v1.reference}\n${repo('<none>')}\n${v3lama.reference}\n`;
      const reference = args.at(-1)!;
      if (reference === v1.reference) return `${v1.created} sha256:${'1'.repeat(64)} \n`;
      if (reference === v3lama.reference) return `${v3lama.created} sha256:${'3'.repeat(64)} ${LAMA}\n`;
      throw new Error('absent');
    };
    const images = await localToolkitImages('/run/d.sock', 'toolkit:1', command);
    expect(images).toEqual([{ ...v1, imageId: `sha256:${'1'.repeat(64)}` }, { ...v3lama, imageId: `sha256:${'3'.repeat(64)}` }]);
    expect(calls[0]).toEqual(['--host', 'unix:///run/d.sock', 'image', 'ls', GENERAL_IMAGE_TOOLKIT_REPOSITORY, '--format', '{{.Repository}}:{{.Tag}}']);
    expect(calls.filter(call => call.includes('inspect')).map(call => call.at(-1))).toEqual([v1.reference, v3lama.reference, 'toolkit:1']);
    expect(await localToolkitImages('/run/d.sock', null, async () => { throw new Error('down'); })).toEqual([]);
  });
});
