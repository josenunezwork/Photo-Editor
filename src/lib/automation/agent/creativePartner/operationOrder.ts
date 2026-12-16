import type { CreativeAssignmentOperationV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1 } from './assignmentValidation';

/** Canonical operation order. Kept apart from the request interpreter, so the workers that only sort a draft do not load it. */
export const CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 =
  Object.freeze(Object.keys(CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1)) as readonly CreativeAssignmentOperationV1['kind'][];
