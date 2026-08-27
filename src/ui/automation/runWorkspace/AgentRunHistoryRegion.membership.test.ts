import { describe, expect, it } from 'vitest';

import {
  expectOwnedMounts,
  sourceFor,
} from '../../../test/agentRunRegionMembership';

/*
 * AX2 — the History (ledger) region's membership, declared beside the region
 * it describes. The parent suite still pins the cross-file total of exactly
 * two ledger mounts; this file owns the history half — its marker and its
 * single mount inside the ledger portal boundary.
 */
const REGION = 'runWorkspace/AgentRunHistoryRegion.tsx';

describe('agent history region membership', () => {
  it('keeps run history in the history module, inside the ledger portal', () => {
    expectOwnedMounts(REGION, ['<RunHistoryDisclosure']);
    expect(sourceFor(REGION).match(/<AgentRunLedgerRegion>/gu)?.length).toBe(1);
  });
});
