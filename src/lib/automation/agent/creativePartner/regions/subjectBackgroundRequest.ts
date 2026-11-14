import type { CreativeAssignmentAttemptV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

export type SubjectBackgroundTarget = 'subject' | 'background';
export interface SubjectBackgroundRequest {
  readonly target: SubjectBackgroundTarget;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
}

/** Target words describe a proposal only; they never supply a mask or admit an operation. */
export function readSubjectBackgroundRequest(
  wording: string,
  origin: CreativeAssignmentAttemptV1['origin'],
): readonly SubjectBackgroundRequest[] | null {
  if (origin !== 'local' || typeof wording !== 'string' || wording.length > 2000) return null;
  const text = wording.toLowerCase().trim().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ')
    .replace(/^please /u, '').replace(/ please$/u, '');
  const subject = '(?:(?:the )?(?:subject|person)|them)';
  const background = '(?:the )?background';
  const at = (target: SubjectBackgroundTarget, operations: readonly CreativeAssignmentOperationValueV1[]): SubjectBackgroundRequest =>
    Object.freeze({ target, operations: Object.freeze(operations.map(operation => Object.freeze(operation))) });
  if (/^(?:(?:blur|soften) (?:the )?background(?: a lot)?|(?:blur|soften) (?:the )?background (?:slightly|a little))$/u.test(text)) {
    const amount = text.endsWith(' a lot') ? 16000 : / (?:slightly|a little)$/u.test(text) ? 3000 : 8000;
    return Object.freeze([at('background', [{ kind: 'gaussian-blur', stdDevMilliPixels: amount }])]);
  }
  if (new RegExp(`^(?:darken|dim) ${background}$`, 'u').test(text)) {
    return Object.freeze([at('background', [{ kind: 'exposure', exposureMilliEv: -350 }])]);
  }
  if (new RegExp(`^brighten ${subject}$`, 'u').test(text)) {
    return Object.freeze([at('subject', [{ kind: 'exposure', exposureMilliEv: 350 }])]);
  }
  if (new RegExp(`^(?:warm up|warm) ${subject}$`, 'u').test(text)) {
    return Object.freeze([at('subject', [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }])]);
  }
  if (new RegExp(`^(?:make ${background} black and white|desaturate ${background}|colou?r pop|keep only ${subject} in colou?r)$`, 'u').test(text)) {
    return Object.freeze([at('background', [{ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 }])]);
  }
  if (new RegExp(`^make ${subject} pop$`, 'u').test(text)) {
    return Object.freeze([
      at('subject', [{ kind: 'exposure', exposureMilliEv: 150 }, { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 100 },
        { kind: 'vibrance', vibrancePermille: 180, saturationPermille: 0 }]),
      at('background', [{ kind: 'exposure', exposureMilliEv: -180 }]),
    ]);
  }
  return null;
}
