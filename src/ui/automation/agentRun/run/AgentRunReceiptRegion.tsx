import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { AgentRunReceiptV1 } from '@/lib/automation/agent/run/agentRunReceipt';
import type { AgentJournalEntryV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunTelemetryLiveViewV1 } from '@/lib/automation/agent/run/agentRunTelemetry';

import { AgentRunLedgerRegion } from './AgentRunRegion';
import { RunReceiptTail } from './RunReceiptTail';
import type { TimelineEntry } from '@/ui/automation/agentRun/workspace/types';

interface AgentRunReceiptRegionProps {
  readonly activeRunSource: AgentRunSourceV1;
  readonly copyRunReceipt: () => Promise<void>;
  readonly downloadRunReceipt: () => void;
  readonly fullRawJournal: readonly AgentJournalEntryV1[];
  readonly hasRunReceipt: boolean;
  readonly journalRunKey: string | null;
  readonly receiptCopyBusy: boolean;
  readonly receiptFeedback: string | null;
  readonly runReceipt: AgentRunReceiptV1 | null;
  readonly telemetryLive: AgentRunTelemetryLiveViewV1 | null;
  readonly timeline: readonly TimelineEntry[];
}

export function AgentRunReceiptRegion({
  activeRunSource,
  copyRunReceipt,
  downloadRunReceipt,
  fullRawJournal,
  hasRunReceipt,
  journalRunKey,
  receiptCopyBusy,
  receiptFeedback,
  runReceipt,
  telemetryLive,
  timeline,
}: AgentRunReceiptRegionProps) {
  return (
    <AgentRunLedgerRegion>
      <RunReceiptTail
        copyBusy={receiptCopyBusy}
        feedback={receiptFeedback}
        hasReceipt={hasRunReceipt}
        journal={fullRawJournal}
        journalRunKey={journalRunKey}
        onCopy={copyRunReceipt}
        onDownload={downloadRunReceipt}
        receipt={runReceipt}
        runSource={activeRunSource}
        telemetry={telemetryLive}
        timeline={timeline}
      />
    </AgentRunLedgerRegion>
  );
}
