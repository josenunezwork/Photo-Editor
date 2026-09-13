/**
 * Epoch-local rendezvous between Autopilot terminal settlement and native
 * output publication.
 *
 * Stop may settle the UI and revoke authority while output publication is
 * still resolving. Durable history cannot guess whether that publication
 * produced an output, so this latch delivers the settlement callback only
 * after both facts exist. It retains only a nullable document id, the exact
 * publication-uncertainty bit, and a callback; no document, grant, provider
 * material, or persistence handle is stored here.
 */
export interface AgentAutopilotSettlementLatchV1 {
  /**
   * Resolves publication exactly once. `null` is a factual no-output result;
   * the optional bit marks a recovery result whose publication state could
   * not be proven.
   */
  resolveOutput(
    outputDocumentId: string | null,
    publicationUncertain?: boolean,
  ): void;
  /** Registers the epoch's terminal publisher exactly once. */
  settle(
    publish: (
      outputDocumentId: string | null,
      publicationUncertain: boolean,
    ) => void,
  ): void;
}

/**
 * Creates one task-epoch latch. Resolution and settlement may arrive in
 * either order. The first value and first callback win, and delivery happens
 * at most once.
 */
export function createAgentAutopilotSettlementLatchV1(): AgentAutopilotSettlementLatchV1 {
  let outputResolved = false;
  let outputDocumentId: string | null = null;
  let publicationUncertain = false;
  let settlementRegistered = false;
  let publishSettlement:
    | ((
        outputDocumentId: string | null,
        publicationUncertain: boolean,
      ) => void)
    | null = null;
  let delivered = false;

  const deliverIfReady = (): void => {
    if (
      delivered ||
      !outputResolved ||
      !settlementRegistered ||
      publishSettlement === null
    )
      return;
    delivered = true;
    const publish = publishSettlement;
    publishSettlement = null;
    try {
      publish(outputDocumentId, publicationUncertain);
    } catch {
      // History is best-effort. Delivery remains consumed so a throwing
      // publisher cannot turn a later duplicate signal into a second append.
    }
  };

  return Object.freeze({
    resolveOutput(
      nextOutputDocumentId: string | null,
      nextPublicationUncertain = false,
    ): void {
      if (outputResolved) return;
      outputResolved = true;
      outputDocumentId = nextOutputDocumentId;
      publicationUncertain = nextPublicationUncertain;
      deliverIfReady();
    },
    settle(
      publish: (
        outputDocumentId: string | null,
        publicationUncertain: boolean,
      ) => void,
    ): void {
      if (settlementRegistered) return;
      settlementRegistered = true;
      publishSettlement = publish;
      deliverIfReady();
    },
  });
}
