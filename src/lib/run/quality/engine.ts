import type { QualityChoice, QualityStanding } from './choice';

/*
 * What a project page and the image engine say to each other about the quality choice. The engine's computer keeps the
 * answer. Types only: installed pages import them, and the checks load with the engine client (`qualityChoiceProtocol.ts`).
 */

export interface QualityChoiceRequest {
  readonly project: { readonly id: string; readonly created: string };
  /** An answer the person just gave. `words` is the digest of what the page showed them. */
  readonly save?: { readonly quality: QualityChoice['quality']; readonly limitMicros: number; readonly words: string };
}

export interface QualityChoiceAnswer {
  /** A run of a project can send photos through this engine. While false there is nothing to choose, and no page asks. */
  readonly canSend: boolean;
  readonly standing: QualityStanding;
  /** What one photo holds of the limit; a smaller limit could never send anything. */
  readonly onePhotoMicros: number;
}
