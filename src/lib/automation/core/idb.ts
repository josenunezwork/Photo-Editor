/** Compatibility facade for the neutral IndexedDB envelope. */
export {
  DEFAULT_IDB_OPEN_TIMEOUT_MS,
  createIndexedDbEnvelope as createAutomationIdbEnvelope,
  idbRequestResult,
} from '@/lib/platform/indexedDb';

export type {
  IndexedDbEnvelope as AutomationIdbEnvelope,
  IndexedDbEnvelopeConfig as AutomationIdbEnvelopeConfig,
  IndexedDbMessages as AutomationIdbMessages,
} from '@/lib/platform/indexedDb';
