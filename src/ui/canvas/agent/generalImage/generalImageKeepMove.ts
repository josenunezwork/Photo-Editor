import type { GeneralImageFrameTransform } from '@/lib/automation/generalImage/framing';
import { publishPointMove, type PointMovePlan } from '@/lib/document/canvasPointMoves';
import { planPhotoPlacement } from '@/lib/document/documentGeometry';
import { publishUnevenMove } from '@/lib/document/unevenMove';
import type { Document } from '@/model/Document';

type Frame = Readonly<{ width: number; height: number }>;

/** How a kept picture moves the photo's points: `uneven` when no point keeps one known place, null when none moves. */
export type KeepMove = PointMovePlan | 'uneven' | null;

/** Where a framed draft laid the photo. Its transform may be written in a smaller version of both sizes. */
export function frameKeepMove(target: Document, output: Frame, laid: GeneralImageFrameTransform): KeepMove {
  if (laid.perspective) return 'uneven';
  return planPhotoPlacement(target, {
    output: { w: output.width, h: output.height }, angle: laid.rotation * Math.PI / 180,
    scale: laid.scale * (laid.source.width / target.width) * (output.width / laid.output.width),
    center: { x: laid.centerX * target.width / laid.source.width, y: laid.centerY * target.height / laid.source.height },
  });
}

export function publishKeepMove<Result>(move: KeepMove, { height, width }: Frame, publish: () => Result): Result {
  if (move === 'uneven') return publishUnevenMove({ w: width, h: height }, publish);
  return move ? publishPointMove(move, publish) : publish();
}
