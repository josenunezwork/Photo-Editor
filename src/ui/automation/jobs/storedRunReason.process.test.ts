import { expect, it } from 'vitest';

import { storedRunReportText } from './storedRunReason';

// In a process of its own: a time zone set in a worker thread never reaches its clock.
it('shows the moment a report was stored in this device\'s time zone', () => {
  const zone = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    expect(storedRunReportText('Completed: 2026-12-22T02:30:00.000Z')).toMatch(/^Ended: .*21.*6:30/u);
    process.env.TZ = 'Asia/Tokyo';
    expect(storedRunReportText('Completed: 2026-12-22T02:30:00.000Z')).toMatch(/^Ended: .*22.*11:30/u);
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});
