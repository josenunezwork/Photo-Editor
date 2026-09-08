import { useEffect, useMemo, useRef } from 'react';

import {
  canAddDocumentTab,
  formatDocumentTabsMemory,
  toDocumentTabSummary,
  type DocumentTabSession,
} from '@/lib/document/documentTabs';

import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

type GatewayDerivedKey =
  | 'renderPrecision'
  | 'creativeStudioRendererGeneration'
  | 'documentTabs'
  | 'activeDocumentTabId'
  | 'documentTabsBusy'
  | 'canAddDocumentTab'
  | 'documentTabsMemoryLabel';

export type AgentCanvasGatewayCommands = Omit<CanvasActions, GatewayDerivedKey>;

export interface AgentCanvasGatewayPorts {
  readonly activeDocumentTabId: string;
  readonly documentTabs: readonly DocumentTabSession[];
  readonly documentTabsBusy: boolean;
  readonly renderPrecision: CanvasActions['renderPrecision'];
  readonly creativeStudioRendererGeneration: number;
  readonly commands: AgentCanvasGatewayCommands;
  readonly register: (actions: CanvasActions | null) => void;
}

/**
 * Owns assembly and registration of the complete canvas gateway. CanvasView
 * supplies concrete commands; this boundary derives tab authority metadata so
 * no automation consumer can observe a partially assembled or stale surface.
 */
const DERIVED_KEYS: readonly GatewayDerivedKey[] = [
  'renderPrecision',
  'creativeStudioRendererGeneration',
  'documentTabs',
  'activeDocumentTabId',
  'documentTabsBusy',
  'canAddDocumentTab',
  'documentTabsMemoryLabel',
];

function createGatewayAuthority(latestPortsRef: { current: AgentCanvasGatewayPorts }): CanvasActions {
  const readDerived = (property: GatewayDerivedKey): CanvasActions[GatewayDerivedKey] => {
    const current = latestPortsRef.current;
    const activeTab = current.documentTabs.find((tab) => tab.id === current.activeDocumentTabId) ?? null;
    switch (property) {
      case 'renderPrecision': return current.renderPrecision;
      case 'creativeStudioRendererGeneration': return current.creativeStudioRendererGeneration;
      case 'documentTabs': return current.documentTabs.map(toDocumentTabSummary);
      case 'activeDocumentTabId': return current.activeDocumentTabId;
      case 'documentTabsBusy': return current.documentTabsBusy;
      case 'canAddDocumentTab': return activeTab?.kind === 'empty' || canAddDocumentTab(current.documentTabs);
      case 'documentTabsMemoryLabel': return formatDocumentTabsMemory(current.documentTabs);
    }
  };
  return new Proxy(Object.create(null) as CanvasActions, {
    get: (_target, property) => {
      if (typeof property === 'string' && DERIVED_KEYS.includes(property as GatewayDerivedKey)) {
        return readDerived(property as GatewayDerivedKey);
      }
      return Reflect.get(latestPortsRef.current.commands, property);
    },
    getOwnPropertyDescriptor: (_target, property) => ({
      configurable: true,
      enumerable: typeof property === 'string',
    }),
    has: (_target, property) => (
      (typeof property === 'string' && DERIVED_KEYS.includes(property as GatewayDerivedKey))
      || Reflect.has(latestPortsRef.current.commands, property)
    ),
    ownKeys: () => [
      ...DERIVED_KEYS,
      ...Reflect.ownKeys(latestPortsRef.current.commands).filter((key) => !DERIVED_KEYS.includes(key as GatewayDerivedKey)),
    ],
  });
}

export function useAgentCanvasGateway(ports: AgentCanvasGatewayPorts): void {
  const latestPortsRef = useRef(ports);
  latestPortsRef.current = ports;

  // The authority reads every derived value live, so command dispatch and
  // automation reads are never stale. React context propagates by identity,
  // though: a single object registered once would leave every rendering
  // consumer — the document tab strip above all — painting the tab titles,
  // memory label, and busy affordance it saw when the gateway first mounted.
  // Publishing a fresh authority whenever the derived tab/render state changes
  // restores that notification without re-registering on command churn.
  const actions = useMemo(
    () => createGatewayAuthority(latestPortsRef),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Derived tab/render values intentionally publish a new authority identity so rendering consumers refresh without command-churn re-registration.
    [ports.activeDocumentTabId, ports.documentTabs, ports.documentTabsBusy, ports.renderPrecision, ports.creativeStudioRendererGeneration],
  );

  useEffect(() => {
    ports.register(actions);
    return () => ports.register(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Register against the stable register port; adding the whole per-render ports object would unregister and re-register on command churn.
  }, [actions, ports.register]);
}
