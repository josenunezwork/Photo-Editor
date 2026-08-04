/**
 * The browser bridge's mock AI-Edit methods used to resolve with only the bare
 * {@link OpenAiAutomationRunResult}. Everything else a caller needed — which
 * source image was imported, where the image context came from, and whether the
 * run's mutations actually verified — was observable ONLY by scraping the
 * Automation panel's `data-automation-openai-*` attributes after a fixed sleep.
 *
 * That made a cosmetic panel change a silent breaking change for agents, and it
 * made every generated snippet race a React render. This module turns those
 * facts into an additive `browserRun` field on the resolved value, so the call's
 * return value is the whole contract.
 *
 * It is purely derived: every field comes from the same
 * {@link OpenAiAutomationBrowserRunEventDetail} the panel already consumes, and
 * `mutationVerification` uses the same pure
 * {@link openAiAutomationRunVerificationState} the panel badge uses. Nothing is
 * removed from the existing result shape.
 */
import {
  openAiAutomationRunVerificationState,
  type OpenAiAutomationRunResult,
} from './responsesProtocol';
import type {
  OpenAiAutomationBrowserRunEventDetail,
  OpenAiAutomationBrowserRunSource,
  OpenAiAutomationImageContextSource,
} from './openaiBrowser';

/** Serializable, panel-free summary of one browser mock AI-Edit run. */
export interface OpenAiAutomationBrowserRunFacts {
  /** Human-readable snapshot label, e.g. `1080x1080 compositor snapshot`. */
  imageContextLabel: string | null;
  /** Non-fatal snapshot capture error, when the run fell back to another source. */
  imageContextError: string | null;
  imageContextSource: OpenAiAutomationImageContextSource;
  /** The trimmed instruction the run actually executed. */
  instruction: string;
  /** Same verdict the panel's "Mock verification" badge shows. */
  mutationVerification: 'failed' | 'unverified' | 'verified';
  source: OpenAiAutomationBrowserRunSource;
  /** File name of the imported source image, or `null` when none was imported. */
  sourceImageName: string | null;
}

export interface OpenAiAutomationBrowserApiResult extends OpenAiAutomationRunResult {
  browserRun: OpenAiAutomationBrowserRunFacts;
}

/** Additively decorates a browser mock run result with its own run-event facts. */
export function openAiAutomationBrowserApiResult(
  detail: OpenAiAutomationBrowserRunEventDetail,
): OpenAiAutomationBrowserApiResult {
  const sourceImageName = detail.sourceImageName?.trim();

  return {
    ...detail.result,
    browserRun: {
      imageContextLabel: detail.imageContext?.label ?? null,
      imageContextError: detail.imageContextError,
      imageContextSource: detail.imageContextSource,
      instruction: detail.instruction.trim(),
      mutationVerification: openAiAutomationRunVerificationState(detail.result),
      source: detail.source,
      sourceImageName: sourceImageName && sourceImageName.length > 0 ? sourceImageName : null,
    },
  };
}
