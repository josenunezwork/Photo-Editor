import type { DirectPictureRequest, DirectPictureYes, DirectPictureYesRecorded } from './directPictureProtocol';
import { GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE, GeneralImageImageServiceError } from './errors';
import type { GeneralImageServiceResult } from './types';

/** The page's half of a direct picture: a person's press, then the one call it allows (ADR draft-quickedit). */
export interface DirectPicturePort {
  /** Called in the handler of the press and nowhere else. */
  agreeToDirectPicture?(yes: DirectPictureYes, signal: AbortSignal): Promise<DirectPictureYesRecorded>;
  directPicture?(request: DirectPictureRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
}

/** The request parsers load with the first direct picture; the card that offers it needs none of them. */
export function createDirectPictureClient(request: (path: string, body: unknown, signal: AbortSignal, timeoutMs?: number) => Promise<unknown>): Required<DirectPicturePort> {
  return {
    async agreeToDirectPicture(input, signal) {
      const { parseDirectPictureYes, parseDirectPictureYesRecorded } = await import('./directPictureProtocol');
      const sent = parseDirectPictureYes(input);
      if (!sent) throw new Error(GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE);
      const recorded = parseDirectPictureYesRecorded(await request('direct-picture/agree', sent, signal));
      if (!recorded || recorded.taskId !== sent.taskId) throw new Error('The image worker returned an invalid response.');
      return recorded;
    },
    async directPicture(input, signal) {
      const [{ directPicturePlace, parseDirectPictureRequest }, { parseGeneralImageServiceResult }] = await Promise.all([import('./directPictureProtocol'), import('./protocol')]);
      const sent = parseDirectPictureRequest(input);
      if (!sent) throw new GeneralImageImageServiceError('input', 'notSent', undefined, 'invalid-request');
      const result = parseGeneralImageServiceResult(await request('direct-picture', sent, signal));
      if (!result || !directPicturePlace(result, sent.source)) throw new Error('The image worker returned an invalid response.');
      return result;
    },
  };
}
