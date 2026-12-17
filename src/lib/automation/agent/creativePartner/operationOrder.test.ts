import { expect, it } from 'vitest';
import { CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1 } from './assignmentValidation';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from './operationOrder';

it('lists every operation in the order the validation table ranks them', () => {
  expect(CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1).toEqual(Object.keys(CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1));
});
