import { useEffect, useRef } from 'react';

import {
  canAddDocumentTab,
  formatDocumentTabsMemory,
  toDocumentTabSummary,
  type DocumentTabSession,
} from '@/lib/documentTabs';

import type { CanvasActions } from '../CanvasActionsContext';

type GatewayDerivedKey =
  | 'renderPrecision'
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
  readonly commands: AgentCanvasGatewayCommands;
  readonly register: (actions: CanvasActions | null) => void;
}

/**
 * Owns assembly and registration of the complete canvas gateway. CanvasView
 * supplies concrete commands; this boundary derives tab authority metadata so
 * no automation consumer can observe a partially assembled or stale surface.
 */
export function useAgentCanvasGateway(ports: AgentCanvasGatewayPorts): void {
  const latestPortsRef = useRef(ports);
  latestPortsRef.current = ports;
  const stableActionsRef = useRef<CanvasActions | null>(null);

  if (!stableActionsRef.current) {
    const derivedKeys: readonly GatewayDerivedKey[] = [
      'renderPrecision',
      'documentTabs',
      'activeDocumentTabId',
      'documentTabsBusy',
      'canAddDocumentTab',
      'documentTabsMemoryLabel',
    ];
    const readDerived = (property: GatewayDerivedKey): CanvasActions[GatewayDerivedKey] => {
      const current = latestPortsRef.current;
      const activeTab = current.documentTabs.find((tab) => tab.id === current.activeDocumentTabId) ?? null;
      switch (property) {
        case 'renderPrecision': return current.renderPrecision;
        case 'documentTabs': return current.documentTabs.map(toDocumentTabSummary);
        case 'activeDocumentTabId': return current.activeDocumentTabId;
        case 'documentTabsBusy': return current.documentTabsBusy;
        case 'canAddDocumentTab': return activeTab?.kind === 'empty' || canAddDocumentTab(current.documentTabs);
        case 'documentTabsMemoryLabel': return formatDocumentTabsMemory(current.documentTabs);
      }
    };
    stableActionsRef.current = new Proxy(Object.create(null) as CanvasActions, {
      get: (_target, property) => {
        if (typeof property === 'string' && derivedKeys.includes(property as GatewayDerivedKey)) {
          return readDerived(property as GatewayDerivedKey);
        }
        return Reflect.get(latestPortsRef.current.commands, property);
      },
      getOwnPropertyDescriptor: (_target, property) => ({
        configurable: true,
        enumerable: typeof property === 'string',
      }),
      has: (_target, property) => (
        (typeof property === 'string' && derivedKeys.includes(property as GatewayDerivedKey))
        || Reflect.has(latestPortsRef.current.commands, property)
      ),
      ownKeys: () => [
        ...derivedKeys,
        ...Reflect.ownKeys(latestPortsRef.current.commands).filter((key) => !derivedKeys.includes(key as GatewayDerivedKey)),
      ],
    });
  }

  useEffect(() => {
    const actions = stableActionsRef.current;
    if (!actions) return undefined;
    ports.register(actions);
    return () => ports.register(null);
  }, [ports.register]);
}
