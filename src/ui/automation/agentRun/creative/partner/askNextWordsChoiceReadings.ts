import type { VagueReading } from '@/lib/automation/agent/creativePartner/vagueAskReading';

type NotedReadings = Readonly<{ documentId: string; text: string; readings: readonly VagueReading[] }>;

/**
 * What else the newest vague request may have meant, measured by the photo's host as it read the words. In memory, for
 * one request on one photo. The host notes it before the answer settles, so the panel finds it when it draws the
 * answer and nothing has to listen for a change.
 */
let noted = null as NotedReadings | null;

export function noteAskVagueReadings(next: NotedReadings | null): void {
  noted = next;
}

/** The other readings for these words on this photo; none for any other request. */
export function peekAskVagueReadings(documentId: string | null | undefined, text: string): readonly VagueReading[] {
  return noted !== null && noted.documentId === documentId && noted.text.trim() === text.trim() ? noted.readings : [];
}
