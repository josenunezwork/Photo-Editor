// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { clampNoticeText } from '@/ui/primitives/clampNotice';

import { SeriesNeutralAreaPicker, type SeriesNeutralAreaProps } from './SeriesGroupReview';
import { SERIES_COPY as COPY } from './seriesCopy';

afterEach(cleanup);

const START: SeriesNeutralAreaProps['patch'] = {
  kind: 'neutral-patch', sourceDigest: 'source-digest', rect: { x: 10, y: 20, width: 30, height: 40 },
  sourceHead: { documentRefId: 'photo', headTileDocumentId: 'exact-head', headRevisionAtAdd: 0, versionCount: 0 },
};

function Picker() {
  const [patch, setPatch] = useState(START);
  const [confirmed, setConfirmed] = useState(false);
  return <SeriesNeutralAreaPicker confirmed={confirmed} disabled={false} height={100} onAccept={() => undefined} onChange={setPatch}
    onConfirm={setConfirmed} patch={patch} reliableSamples={256} sourceUrl="blob:exact-source" width={100} />;
}
const field = (name: string) => screen.getByRole<HTMLInputElement>('spinbutton', { name });

describe('typing the neutral area', () => {
  it('clears to empty and takes the typed number', async () => {
    const user = userEvent.setup({ delay: null });
    render(<Picker />);
    await user.click(screen.getByText(COPY.neutralDetails));
    await user.clear(field(COPY.width));
    expect(field(COPY.width).value).toBe('');
    await user.type(field(COPY.width), '15');
    await user.tab();
    expect(field(COPY.width).value).toBe('15');
  });

  it('says so when the width runs past the edge of the photo', async () => {
    const user = userEvent.setup({ delay: null });
    render(<Picker />);
    await user.click(screen.getByText(COPY.neutralDetails));
    await user.clear(field(COPY.width));
    await user.type(field(COPY.width), '95');
    await user.tab();
    expect(field(COPY.width).value).toBe('90');
    expect(screen.getByText(clampNoticeText(COPY.width, 95, 90, 'px'))).toBeTruthy();
  });
});
