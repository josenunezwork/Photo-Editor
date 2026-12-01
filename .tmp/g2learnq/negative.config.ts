import control from './replay.config';

export default {
  ...control,
  test: { ...control.test, include: ['src/lib/automation/generalImage/projectMethodSynthesis.test.ts'] },
};
