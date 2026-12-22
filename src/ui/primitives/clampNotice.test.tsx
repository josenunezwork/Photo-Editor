// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ClampNotice, clampNoticeText } from './clampNotice';
import * as sizeDialog from '@/ui/dialogs/SizeOnlyDialog';

afterEach(cleanup);

describe('clampNoticeText', () => {

  it('is the very function the size dialogs still export', () => {
    expect(sizeDialog.clampNoticeText).toBe(clampNoticeText);
    expect(sizeDialog.ClampNotice).toBe(ClampNotice);
  });
});
