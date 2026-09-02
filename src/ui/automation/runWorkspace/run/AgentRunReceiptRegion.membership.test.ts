import { describe, expect, it } from 'vitest';

import {
  expectOwnedMounts,
  sourceFor,
} from '../../../../test/agentRunRegionMembership';

/*
 * AX2 — the Receipt (ledger) region's membership, declared beside the region
 * it describes. The parent suite still pins the cross-file total of exactly
 * two ledger mounts; this file owns the receipt half — its marker and its
 * single mount inside the ledger portal boundary.
 */
const REGION = 'runWorkspace/run/AgentRunReceiptRegion.tsx';

describe('agent receipt region membership', () => {
  it('keeps the run receipt in the receipt module, inside the ledger portal', () => {
    expectOwnedMounts(REGION, ['<RunReceiptTail']);
    expect(sourceFor(REGION).match(/<AgentRunLedgerRegion>/gu)?.length).toBe(1);
  });
});
