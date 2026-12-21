import { expect, it } from 'vitest';
import { webPlatformHost, type PlatformEngineSection } from '@/lib/platform/host/platformHost';
import {
  GENERAL_IMAGE_PROGRESS_COPY as PROGRESS,
  GENERAL_IMAGE_SETUP_COPY as SETUP,
  formatSeconds,
  generalImageEngineSetupCopy,
  usesAppEngineSetup,
} from './generalImageSetupCopy';

it('keeps setup and progress labels free of internal nouns and uses a Unicode ellipsis', () => {
  const copy = [
    ...Object.values(SETUP), ...Object.values(PROGRESS), ...Object.values(PROGRESS.stage),
    ...Object.values(SETUP.engineStart), ...Object.values(SETUP.engineRestart),
    PROGRESS.request(1, 3), PROGRESS.attemptEntry(1, 'experiment', 'candidate'),
    PROGRESS.attemptDraft('1'), PROGRESS.attemptNote('Critics check candidates across tasks.'),
  ];
  for (const value of copy) {
    if (typeof value === 'string') expect(value).not.toMatch(/\b(?:candidates?|critics?|tasks?)\b|\.{3}/i);
  }
  expect(SETUP.setup).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  expect(SETUP.engineReconnecting.endsWith('…')).toBe(true);
});

it('keeps developer npm/Terminal text on the web and omits npm/Terminal on desktop', () => {
  expect(usesAppEngineSetup(webPlatformHost)).toBe(false);
  const web = generalImageEngineSetupCopy(webPlatformHost);
  expect(web).toEqual({
    mode: 'developer',
    status: 'The engine is not running.',
    before: 'Start it with ',
    command: 'npm run engine',
    after: '. The link it prints opens Ask connected.',
    addressDisclosure: 'Image Engine Address',
  });

  const supervisedHost = { ...webPlatformHost, engine: {} as PlatformEngineSection };
  expect(usesAppEngineSetup(supervisedHost)).toBe(true);
  const supervised = generalImageEngineSetupCopy(supervisedHost);
  expect(supervised).toEqual({
    mode: 'app',
    status: 'The image engine isn’t running.',
    fallback: 'Restart GIMPshop to start it.',
    supervised: true,
    addressDisclosure: 'Advanced',
  });
  for (const value of Object.values(supervised)) {
    if (typeof value === 'string') expect(value).not.toMatch(/\bnpm\b|Terminal/i);
  }

  const unsupervisedDesktop = { ...webPlatformHost, files: {} as NonNullable<typeof webPlatformHost.files> };
  expect(usesAppEngineSetup(unsupervisedDesktop)).toBe(true);
  const fallback = generalImageEngineSetupCopy(unsupervisedDesktop);
  expect(fallback).toEqual({
    mode: 'app',
    status: 'The image engine isn’t running.',
    fallback: 'Restart GIMPshop to start it.',
    supervised: false,
    addressDisclosure: 'Advanced',
  });
});

it('calls what the engine made a draft and its log entries steps', () => {
  expect(PROGRESS.repairRound(2)).toBe('draft 2');
  expect(PROGRESS.attempts(3)).toBe('Work log (3)');
  expect(PROGRESS.attemptMeaning(3, 2)).toBe('3 steps recorded on this device. 2 steps since the latest accepted verdict or the request’s start.');
  expect(PROGRESS.attemptEntry(1, 'experiment', 'candidate').startsWith('Step 1 · ')).toBe(true);
});

it('counts elapsed and remaining time as m:ss, like the rail and the photo pill', () => {
  expect(formatSeconds(105)).toBe('1:45');
  expect(formatSeconds(12)).toBe('0:12');
  expect(formatSeconds(0)).toBe('0:00');
});

it('names the sharing list the same way on the setup form, the send card and the notice that points at it', async () => {
  const { GENERAL_IMAGE_COPY } = await import('./generalImageCopy');
  const { GENERAL_IMAGE_SEND_CARD_COPY } = await import('./generalImageSendCardCopy');
  expect(SETUP.whatIsShared).toBe('What leaves this device');
  expect(SETUP.whatIsShared).toBe(GENERAL_IMAGE_SEND_CARD_COPY.whatLeavesDevice);
  expect(GENERAL_IMAGE_COPY.expressImageServiceChanged.endsWith('Check “What leaves this device”, then start.')).toBe(true);
});
