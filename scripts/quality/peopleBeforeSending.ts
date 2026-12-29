import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { METHOD_SAM_VERSION } from '@/lib/automation/generalImage/methodSamProtocol';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { bytesToBase64 } from '@/lib/automation/generalImage/pixels';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { downscaleForSam } from '@/lib/segmentation/localSamRaster';
import { SAM31_VERSION } from '@/lib/segmentation/sam31Protocol';
import { engineSettingsPath, readEngineSettings } from '../generalImageWorker/engineSettings';
import { Sam31Runner } from '../generalImageWorker/sam31Runner';
import { decodeSourceSrgb } from '../marketplaceBatch/decode';

/**
 * Looks for people before a photo may leave this computer. The release's own person check (releasePersonCheck.ts) decides
 * what may be released and reads doubt as "no person"; this one decides what may be sent and reads doubt as a person. The
 * two rules must not be merged.
 */
export type PeopleLook = 'clear' | 'person-or-unsure' | 'check-failed';
export interface PeopleBeforeSending { look(photo: Uint8Array): Promise<PeopleLook>; close(): Promise<void> }

/**
 * One pixel of bare skin at this confidence is already a doubt. Clothed people with no skin showing are left to SAM 3.1.
 */
export const SENDING_SKIN_THRESHOLD = 0.3;
/**
 * What SAM 3.1 is asked for. Any answer keeps the photo here, however small. A weak one never arrives: for these words the
 * runner drops everything under a score of 0.5 (`STRICT_THRESHOLD_PROMPT_RE` in sam31Native.py), so silence is not proof.
 */
const NOUNS = ['person', 'hand', 'face', 'animal'] as const;

type Frame = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
export interface PeoplePorts {
  /** The bundled person model's skin at `SENDING_SKIN_THRESHOLD`; null when no pixel reaches it. */
  readonly segmentPeople: LocalObjectModelPorts['segmentPeople'];
  readonly segmenter: MethodSamPort;
}

export async function lookForPeople(source: Frame, ports: PeoplePorts): Promise<PeopleLook> {
  const working = localMethodWorkingSource(source);
  const people = await ports.segmentPeople({ width: working.width, height: working.height, rgba: working.data });
  if (people?.some(value => value > 0)) return 'person-or-unsure';
  const { raster } = downscaleForSam(source), sha256 = await sha256Bytes(raster.rgba);
  const base = { version: METHOD_SAM_VERSION, requestId: 'sending-people-' + sha256.slice(0, 16),
    source: { width: raster.width, height: raster.height, rgbaBase64: bytesToBase64(raster.rgba), sha256 } };
  for (const noun of NOUNS) {
    const { masks, detectedCount } = await ports.segmenter.segment({ ...base, mode: 'text', text: noun }, AbortSignal.timeout(180_000));
    if (masks.length || detectedCount) return 'person-or-unsure';
  }
  return 'clear';
}

/** Where this computer's SAM 3.1 is, from the engine's settings; throws where it is not set up. */
export const samParts = async (environment: NodeJS.ProcessEnv) => {
  const settings = await readEngineSettings(engineSettingsPath(environment));
  const python = settings['sam31-python'], checkpoint = settings['sam31-checkpoint'], codeRoot = settings['sam31-code-root'];
  if (!python || !checkpoint || !codeRoot) throw new Error('SAM 3.1 is not set up.');
  await Promise.all([python, checkpoint, codeRoot].map(path => access(path)));
  return { python, checkpoint, codeRoot };
};

/** Whether both models of the check are installed; without SAM 3.1 no photo is sent, so nobody is asked either. */
export const peopleCheckReady = (environment: NodeJS.ProcessEnv = process.env): Promise<boolean> => samParts(environment).then(() => true, () => false);

/** The check with this computer's models, loaded for the first photo. No Look decides whether it runs. */
export function openPeopleBeforeSending(): PeopleBeforeSending {
  let opened: Promise<{ ports: PeoplePorts; close(): Promise<void> }> | undefined;
  const open = async () => {
    const [{ openLocalPersonModel }, { OWN_PROCESS_GROUP }, parts] = await Promise.all([import('../catalogue/localPersonEvidence'), import('../catalogue/sharedObjectModel'), samParts(process.env)]);
    const person = openLocalPersonModel('skin', SENDING_SKIN_THRESHOLD);
    const sam = new Sam31Runner({ ...parts, spawn: (command, args, { env }) => spawn(command, [...args], { ...OWN_PROCESS_GROUP, stdio: 'pipe', env }) });
    const segmenter: MethodSamPort = { segment: async (request, signal) => ({ ...await sam.segment({ ...request, version: SAM31_VERSION }, signal), version: METHOD_SAM_VERSION }) };
    return { ports: { segmentPeople: person.segmentPeople, segmenter }, close: async () => { await Promise.all([person.close(), sam.close()]); } };
  };
  return {
    async look(photo) {
      try {
        const decoded = await decodeSourceSrgb(photo);
        if (!decoded.ok) return 'check-failed';
        return await lookForPeople(decoded.source, (await (opened ??= open())).ports);
      } catch { return 'check-failed'; }
    },
    async close() { await opened?.then(models => models.close(), () => undefined); },
  };
}
