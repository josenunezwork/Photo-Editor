import { admitCreativeLocalReferenceV1 } from './referenceAdmission';
import type { CreativeReferenceAdmissionInputV1, CreativeReferenceAdmissionPortV1, CreativeReferenceAdmissionResultV1 } from './creativeSessionTypes';

/** A single session owner; replacement and teardown invalidate pending decodes. */
export function createCreativeReferenceResourcesV1(port: CreativeReferenceAdmissionPortV1) {
  let sequence = 0;
  let current: Extract<CreativeReferenceAdmissionResultV1, { code: 'admitted' }> | null = null;
  const clear = () => {
    sequence += 1;
    const previous = current;
    current = null;
    previous?.release();
  };
  return Object.freeze({
    read: () => current?.reference ?? null,
    clear,
    async select(input: CreativeReferenceAdmissionInputV1): Promise<CreativeReferenceAdmissionResultV1> {
      clear();
      const admittedSequence = sequence;
      const outcome = await admitCreativeLocalReferenceV1({
        ...input,
        isCurrent: () => sequence === admittedSequence && input.isCurrent(),
      }, port);
      if (outcome.code === 'admitted') {
        if (sequence !== admittedSequence || input.signal.aborted || !input.isCurrent()) {
          outcome.release();
          return { code: 'refused', reason: 'cancelled' };
        }
        current = outcome;
      }
      return outcome;
    },
  });
}
