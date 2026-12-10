import { join } from 'node:path';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { confidentExclusions, withCorroboratedPeople, type MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { METHOD_SAM_VERSION, type MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { bytesToBase64, decodeGeneralImageBytes } from '@/lib/automation/generalImage/pixels';
import { downscaleForSam } from '@/lib/segmentation/localSamRaster';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { batchRead } from './batchJournal';
import { LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';

type Frame = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };

/**
 * What the release-level person check found on one original about to be released:
 * - `clear`: the bundled person model found no person;
 * - `set-aside`: its mask lay on the product and SAM 3.1 confidently saw no person or animal (a selfie-model false alarm);
 * - `person`: a person is kept, so the photo is held as a lifestyle photo;
 * - `unavailable`: the check itself failed, so the photo is held rather than released unchecked.
 */
export interface ReleasePersonReading {
  readonly verdict: 'clear' | 'set-aside' | 'person' | 'unavailable';
  /** Share of the working frame the person mask covers. */
  readonly personShare?: number;
  /** SAM 3.1's answer: true sees a person or animal, null could not say. Absent when not asked (no mask, or no SAM). */
  readonly samSeesPerson?: boolean | null;
  readonly error?: string;
}

/** The held reason a person reading gives a row, or null when the row may be released. */
export function releasePersonHoldReason(reading: ReleasePersonReading | undefined): string | null {
  if (!reading) return null;
  return reading.verdict === 'person' ? LIFESTYLE_SOURCE_HOLD : reading.verdict === 'unavailable' ? 'person-check-unavailable' : null;
}

export interface ReleasePersonPorts {
  /** The bundled person model on the Method's working grid (`openLocalPersonModel`). */
  readonly segmentPeople: LocalObjectModelPorts['segmentPeople'];
  /** The object model's product plane; absent, a person mask cannot be measured against the product and is kept. */
  readonly segmentObject?: LocalObjectModelPorts['segmentObject'];
  /** Whether SAM 3.1 confidently sees a person or animal in the frame; null when it cannot say. */
  readonly samSeesPerson?: (source: Frame) => Promise<boolean | null>;
}

/**
 * Below this share of the frame a person mask is a speck, not a hand: set aside when SAM 3.1 confidently sees no person
 * or animal. Measured: product specks 0.0012 (batchrun headphones2-v23); persons 0.128 to 0.887 (20 calibration photos).
 */
export const RELEASE_PERSON_SPECK_SHARE = 0.01;

/**
 * One original: the person model on the source, then Method's own corroboration (`withCorroboratedPeople`): a mask lying
 * almost wholly on the product is set aside only when SAM 3.1 confidently finds no person or animal. Without SAM or the
 * object model the mask keeps the hold.
 */
export async function readReleasePerson(source: Frame, ports: ReleasePersonPorts): Promise<ReleasePersonReading> {
  const working = localMethodWorkingSource(source);
  const frame = { width: working.width, height: working.height, rgba: working.data };
  const people = await ports.segmentPeople(frame);
  const area = people ? people.reduce((sum, value) => sum + Number(value >= 128), 0) : 0;
  if (!people || !area) return { verdict: 'clear' };
  const personShare = area / people.length;
  if (!ports.segmentObject || !ports.samSeesPerson) return { verdict: 'person', personShare };
  // SAM first: it answers in about 0.2 s where the object model takes about 5 s, and any answer but a confident "no"
  // keeps the mask whatever the product measures, so the object model runs only when its measure can still matter.
  const samSeesPerson = await ports.samSeesPerson(source).catch(() => null);
  if (samSeesPerson !== false) return { verdict: 'person', personShare, samSeesPerson };
  // A speck SAM confidently calls no person is set aside wherever it lies (a 0.12% speck by a corner badge held a plain
  // headphone shot); the smallest real hand or person measured 12.8% of the frame.
  if (personShare < RELEASE_PERSON_SPECK_SHARE) return { verdict: 'set-aside', personShare, samSeesPerson };
  const corroborated = withCorroboratedPeople({ segmentObject: ports.segmentObject, segmentPeople: async () => people }, async () => samSeesPerson);
  await corroborated.segmentObject(source);
  const kept = await corroborated.segmentPeople(frame);
  return { verdict: kept ? 'person' : 'set-aside', personShare, samSeesPerson };
}

const EXCLUDED_NOUNS = ['person', 'animal'] as const;

/** SAM 3.1 asked for a person and an animal, read with Method's own confidence floor (`confidentExclusions`). */
export async function samSeesPersonOrAnimal(port: MethodSamPort, source: Frame): Promise<boolean | null> {
  try {
    const { raster } = downscaleForSam(source);
    const digest = await sha256Bytes(raster.rgba);
    const signal = AbortSignal.timeout(180_000);
    const base = { version: METHOD_SAM_VERSION, requestId: 'release-person-' + digest.slice(0, 16),
      source: { width: raster.width, height: raster.height, rgbaBase64: bytesToBase64(raster.rgba), sha256: digest } };
    const decode = (response: MethodSamResponse) => response.masks.map(entry => {
      const mask = decodeGeneralImageBytes(entry.alpha8Base64, raster.width * raster.height);
      if (!mask) throw new Error('invalid-local-sam-mask');
      return { mask, score: entry.score };
    });
    for (const noun of EXCLUDED_NOUNS) {
      if (confidentExclusions(decode(await port.segment({ ...base, mode: 'text', text: noun }, signal))).length) return true;
    }
    return false;
  } catch {
    return null;
  }
}

/**
 * The release's person check over the originals about to be released. Models load on first need: the object model
 * only for a photo with a person mask, SAM 3.1 only for a mask lying on the product. A photo the check cannot read is
 * `unavailable` (held).
 */
export async function openReleasePersonCheck(method: unknown) {
  const [{ openLocalPersonModel }, { openCatalogueSubjectSupport }] = await Promise.all([import('./localPersonEvidence'), import('./localMethod')]);
  const person = openLocalPersonModel();
  const { support, close } = await openCatalogueSubjectSupport({ method });
  let decoder: Promise<BrowserColorDecoder> | undefined;
  const segmenter = support.segmenter;
  const ports: ReleasePersonPorts = {
    segmentPeople: frame => person.segmentPeople(frame),
    ...(support.objectModel ? { segmentObject: support.objectModel.segmentObject } : {}),
    ...(segmenter ? { samSeesPerson: (source: Frame) => samSeesPersonOrAnimal(segmenter, source) } : {}),
  };
  return {
    async run(input: string, sources: readonly string[]): Promise<Map<string, ReleasePersonReading>> {
      const readings = new Map<string, ReleasePersonReading>();
      for (const source of sources) {
        try {
          const decoded = await decodeSourceSrgb(new Uint8Array(await batchRead(join(input, source), 128 * 1024 ** 2)),
            () => decoder ??= startBrowserColorDecoder());
          if (!decoded.ok) throw new Error(decoded.reason);
          readings.set(source, await readReleasePerson(decoded.source, ports));
        } catch (error) {
          readings.set(source, { verdict: 'unavailable', error: error instanceof Error ? error.message.split('\n', 1)[0]! : String(error) });
        }
      }
      return readings;
    },
    async close() {
      await Promise.all([person.close(), close(), (await decoder?.catch(() => undefined))?.close()]);
    },
  };
}
