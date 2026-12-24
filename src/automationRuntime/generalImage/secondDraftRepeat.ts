import { geminiRegionalMaskImageNeeded } from '@/lib/automation/generalImage/geminiMaskGate';
import type { PixelRect, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidPatchPrompt, type PaidSecondTryReason } from '@/lib/automation/generalImage/paidPatchPrompt';
import { secondTryLostNote, secondTryReasonOfRefusal } from '@/lib/automation/generalImage/paidRemovalBrief';
import { paidRemovalZone, paidRequestMask } from '@/lib/automation/generalImage/paidMarkFootprint';
import {
  markNearMissSecondPaidSource, resolveNearMissSecondPaidSetting, type NearMissSecondPaidSetting,
} from '@/lib/automation/generalImage/sources/nearMissRefinement';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import type { RemovalMaskStyle } from './imageRouteAvailability';

/** What one paid removal asked for: its instruction, and its mask on the crop at `roi` of the photo. */
export interface PaidRemovalRequestMade {
  readonly prompt: string;
  readonly roi: PixelRect;
  readonly mask: Uint8Array;
  /** The removal's target on the same crop, when it travels beside the mask (the soft zone's core). */
  readonly target?: Uint8Array;
}

/** The size a prompt may state is the crop's, which the engine plans and writes again itself. */
const withoutSizes = (prompt: string) => prompt.replace(/\d+\s*[x×]\s*\d+/gu, '');

/** Whether two masks mark the same photo pixels with the same weight, whatever crop each lies on. */
function sameOnPhoto(first: Uint8Array, firstRoi: PixelRect, second: Uint8Array, secondRoi: PixelRect): boolean {
  let unmatched = 0;
  for (const value of first) if (value) unmatched += 1;
  for (let i = 0; i < second.length; i += 1) {
    const value = second[i]!;
    if (!value) continue;
    const x = secondRoi.x + i % secondRoi.width - firstRoi.x;
    const y = secondRoi.y + Math.floor(i / secondRoi.width) - firstRoi.y;
    if (x < 0 || y < 0 || x >= firstRoi.width || y >= firstRoi.height || first[y * firstRoi.width + x] !== value) return false;
    unmatched -= 1;
  }
  return unmatched === 0;
}

function namedInWords({ roi, mask }: PaidRemovalRequestMade): boolean {
  const rgba = new Uint8Array(mask.length * 4);
  mask.forEach((value, i) => { rgba[i * 4 + 3] = value; });
  return !geminiRegionalMaskImageNeeded('remove', rgba, roi.width, roi.height);
}

/**
 * Whether a second removal draft would buy the first request again. The engine plans its own crop from the mask and
 * writes that crop's size into the prompt, so neither the device's crop nor the stated size makes a request new: only
 * what the service is told to change does, and that depends on how this one is told (`style`).
 */
export function repeatsPaidRemovalRequest(first: PaidRemovalRequestMade, second: PaidRemovalRequestMade, style: RemovalMaskStyle): boolean {
  if (withoutSizes(first.prompt) !== withoutSizes(second.prompt)) return false;
  if (sameOnPhoto(first.mask, first.roi, second.mask, second.roi)) return true;
  if (style === 'target') return Boolean(first.target && second.target && sameOnPhoto(first.target, first.roi, second.target, second.roi));
  return style === 'words' && namedInWords(first) && namedInWords(second);
}

/**
 * The prompt of a removal's paid draft. A second draft with a known `reason` is written out here, because the plug-in and
 * the worker rebuild the wording from a brief and keep only what paidPatchPrompt reads back; every other one is the brief.
 */
export function secondTryPrompt(brief: string, reason: PaidSecondTryReason | null): string {
  return reason ? paidPatchPrompt(brief, { kind: 'remove', secondTry: reason }) : brief;
}

type PaidSource = Extract<Source, { generative: unknown }>;

/** What the host says about a second paid try of a removal; part of the flow's input. */
export interface SecondDraftHost {
  /** How the image service is told what a removal changes (`removalMaskStyle`); absent reads as 'zone'. */
  readonly paidRemovalMaskStyle?: RemovalMaskStyle;
  /**
   * Whether the host admits one more paid image call in this turn after one has already gone. Absent or false keeps a
   * removal to its single paid call. True lets a removal whose paid draft was refused on device, or lost to the local
   * draft, send one second draft on a wider zone. The call still takes its own hold and every other gate.
   */
  readonly maySendAnotherPaidCall?: () => boolean;
  /**
   * Whether the removal's one second try shown for this turn is still free: the slot of the near-miss call after a paid
   * patch won, or of the second draft after it was refused or lost, whichever comes first. `maySendAnotherPaidCall`
   * never sees it. Absent or false keeps every removal to the calls it had before.
   */
  readonly mayRefineNearMiss?: () => boolean;
  /** The bill of the image call that has just delivered; absent when the host does not know it. */
  readonly lastImageCharge?: () => Readonly<{ chargedMicros: number }> | undefined;
}

export interface SecondDraftBook {
  /** Whether `layerId` may have a second draft after `first`; a yes uses up the layer's only one. */
  admit(layerId: string, first: PaidSource): boolean;
  /** Notes that `second` is the second draft after `first`: it is marked as a second try, and the spend ledger picks its slot. */
  follow(second: PaidSource, first: PaidSource): void;
  /** Records what `source` is about to ask for. Throws when it is a second draft that would repeat the first request. */
  recordRequest(source: PaidSource, roi: PixelRect, alpha: Uint8Array): void;
  /** Runs the paid call of `source` and notes whether a picture came back for it. */
  notePicture<T>(source: PaidSource, call: () => Promise<T> | T): Promise<T>;
  /** Whether a picture came back for `source`: delivered, or charged and refused by the service's own check. */
  pictureJudged(source: PaidSource): boolean;
  /** What the service's own check found wrong with the picture that came back for `source`, when it names one cause. */
  refusalReason(source: PaidSource): PaidSecondTryReason | null;
  /**
   * Tells the person that `source` was not used, when it is a second draft whose picture came back: nothing follows it.
   * Returns whether it did, so that nothing else reports the same picture. `measured`: the device check's own plain line.
   */
  noteLost(source: PaidSource, reason: PaidSecondTryReason | null, measured?: string | null): boolean;
}

/** One run's record of its paid removal requests and their second drafts. */
export function createSecondDraftBook(
  host: SecondDraftHost & { readonly nearMissSecondPaid?: NearMissSecondPaidSetting;
    readonly onJournal?: (stage: 'experiment', text: string, event: 'image-edit-unused') => void }, areaMarkedByPerson: boolean,
): SecondDraftBook {
  /**
   * Paid Sources a picture came back for: delivered, or charged and refused by the service (`replyCharged`). The flow's
   * own `paidSourcesSent` is set before the port may refuse the call, so it does not show that a call really went out.
   */
  const pictureBack = new WeakSet<PaidSource>();
  /** Pictures that came back and may be judged; `refusal` is the service's fixed reason when its own check refused one. */
  const replies = new WeakMap<PaidSource, Readonly<{ charged: boolean; refusal?: string; detail?: string }>>();
  /** What each paid Source asked for. */
  const requests = new WeakMap<PaidSource, PaidRemovalRequestMade>();
  /** A second draft's Source, and the first draft's it follows. */
  const follows = new WeakMap<PaidSource, PaidSource>();
  /** Layers that have had their second draft: there is no third. */
  const layersDone = new Set<string>();
  return {
    admit(layerId, first) {
      if (layersDone.has(layerId)) return false;
      const ordinarySlot = host.maySendAnotherPaidCall?.() === true;
      // The second try answers a picture that came back for this removal; another layer's call does not open it.
      if (!ordinarySlot && (resolveNearMissSecondPaidSetting(host.nearMissSecondPaid) === 'off' || !pictureBack.has(first)
        || host.mayRefineNearMiss?.() !== true)) return false;
      layersDone.add(layerId);
      return true;
    },
    follow(second, first) { follows.set(second, first); },
    recordRequest(source, roi, alpha) {
      const zone = paidRemovalZone(source);
      // The target travels beside the mask unless the person marked the area themselves (the program task's soft zone).
      const target = zone && !areaMarkedByPerson && zone.core.length === alpha.length ? zone.core : undefined;
      const request: PaidRemovalRequestMade = {
        prompt: source.generative.prompt, roi: { ...roi }, mask: (paidRequestMask(source) ?? alpha).slice(), ...(target ? { target } : {}),
      };
      const followed = follows.get(source), first = followed && requests.get(followed);
      // Every automatic second draft passes here, whichever slot of the turn is free: the port then checks the spend and
      // asks the engine to refuse a repeat.
      if (followed) markNearMissSecondPaidSource(source);
      if (first && repeatsPaidRemovalRequest(first, request, host.paidRemovalMaskStyle ?? 'zone')) {
        throw new SourceUnavailableError('source:generative', 'A second try would send the same request again.');
      }
      requests.set(source, request);
    },
    async notePicture(source, call) {
      try {
        const reply = await call();
        pictureBack.add(source);
        replies.set(source, { charged: (host.lastImageCharge?.()?.chargedMicros ?? 0) > 0 });
        return reply;
      } catch (error) {
        if (error instanceof SourceUnavailableError && error.replyCharged === true) {
          pictureBack.add(source);
          if (error.replyRefusal) replies.set(source, { charged: true, refusal: error.replyRefusal, detail: error.replyDetail });
        }
        throw error;
      }
    },
    pictureJudged: source => replies.has(source),
    refusalReason(source) {
      const reply = replies.get(source);
      return secondTryReasonOfRefusal(reply?.refusal, (host.paidRemovalMaskStyle ?? 'zone') !== 'zone', reply?.detail);
    },
    noteLost(source, reason, measured) {
      const reply = follows.has(source) ? replies.get(source) : undefined;
      if (reply) host.onJournal?.('experiment', secondTryLostNote(reason, { charged: reply.charged, ...(measured ? { measured } : {}) }), 'image-edit-unused');
      return reply !== undefined;
    },
  };
}
