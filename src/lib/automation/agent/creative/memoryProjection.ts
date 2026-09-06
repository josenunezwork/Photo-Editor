import { parseCreativeMemoryEventV1, parseCreativeProjectExampleV1, transitionCreativeMemoryEventV1 } from './memoryEvents';
import type { CreativeMemoryEventV1, CreativeMemoryProjectionV1, CreativeProjectExampleV1 } from './creativeSessionTypes';

/** Explicitly selected, available project examples only; no store access or global profile. */
export function projectCreativeMemoryV1(
  projectId: string,
  selectedExamples: readonly CreativeProjectExampleV1[],
  events: readonly CreativeMemoryEventV1[],
): CreativeMemoryProjectionV1 | null {
  if (selectedExamples.length > 3 || events.length > 100) return null;
  const examples = new Map<string, CreativeProjectExampleV1>();
  for (const value of selectedExamples) {
    const example = parseCreativeProjectExampleV1(value);
    if (!example || example.projectId !== projectId || examples.has(example.id)) return null;
    examples.set(example.id, example);
  }
  const settlements = new Map<string, CreativeMemoryEventV1>();
  const eventIds = new Map<string, string>();
  for (const value of events) {
    const event = parseCreativeMemoryEventV1(value);
    if (!event) return null;
    const example = examples.get(event.exampleId);
    // Deleted, unavailable or unselected references cannot influence a proposal.
    if (!example) continue;
    if (example.treatment.templateId !== 'temperature-v1'
      && example.treatment.templateId !== 'exposure-temperature-v1') return null;
    // The event source is the photograph being compared, which may differ from
    // the saved exemplar's photograph. The host binds that witnessed source.
    if (eventIds.has(event.eventId) && eventIds.get(event.eventId) !== event.settlementId) return null;
    eventIds.set(event.eventId, event.settlementId);
    const previous = settlements.get(event.settlementId);
    if (previous) {
      const reconciled = previous.verdict === 'revoked'
        ? transitionCreativeMemoryEventV1(event, previous)
        : transitionCreativeMemoryEventV1(previous, event);
      if (!reconciled) return null;
      settlements.set(event.settlementId, reconciled);
    } else settlements.set(event.settlementId, event);
  }
  const support = new Set<string>();
  const contradiction = new Set<string>();
  const used = new Set<string>();
  for (const event of settlements.values()) {
    if (event.verdict === 'revoked') continue;
    (event.verdict === 'support' ? support : contradiction).add(event.sourceDigest);
    used.add(event.exampleId);
  }
  // One photograph with opposing choices contributes only to the contradictory
  // side, rather than being represented as independent supporting evidence.
  for (const digest of contradiction) support.delete(digest);
  return Object.freeze({ property: 'temperature', supportingSources: support.size,
    contradictingSources: contradiction.size, exampleIds: Object.freeze([...used].sort()) });
}
