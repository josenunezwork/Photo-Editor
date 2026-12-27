import { readCreativeAssignmentCompoundStepsV1, type CreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { readCreativeAssignmentShopOperationV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readBackgroundFrameCompoundV1, type BackgroundFrameCompoundV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { readSubjectBackgroundRequest, type SubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';

type WishRequest = Parameters<typeof readCreativeAssignmentShopOperationV1>[1]
  & Readonly<{ text: string; attempt: Readonly<{ source: Parameters<typeof readCreativeAssignmentCompoundStepsV1>[1] }> }>;

/** The steps of a wish that asks for several things at once. A background with a frame is read first: as plain steps, the frame's own white would cover the background. */
export function readWishSteps(request: WishRequest): Readonly<{ backgroundFrame: BackgroundFrameCompoundV1 | null; compound: CreativeAssignmentCompoundStepsV1 | null }> {
  const { attempt: { source }, text } = request;
  if (readCreativeAssignmentShopOperationV1(text, request) || readSubjectBackgroundRequest(text, 'local', source)) return { backgroundFrame: null, compound: null };
  const backgroundFrame = readBackgroundFrameCompoundV1(text);
  return { backgroundFrame, compound: backgroundFrame ? null : readCreativeAssignmentCompoundStepsV1(text, source) };
}

/** Whether the background is to go, not to be given a color: then no shadow stays under the product. */
export const takesBackgroundAway = (operations: SubjectBackgroundRequest['operations']): boolean =>
  operations.some(operation => operation.kind === 'color-fill' && operation.transparentPermille >= 500);
