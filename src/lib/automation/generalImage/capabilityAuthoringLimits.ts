export const PROJECT_CAPABILITY_AUTHORING_RECIPIENTS = Object.freeze([
  'openai',
  'gemini',
  'codex-cli',
  'claude-cli',
  'agy-cli',
] as const);

export type ProjectCapabilityAuthoringRecipient = typeof PROJECT_CAPABILITY_AUTHORING_RECIPIENTS[number];

export function isProjectCapabilityAuthoringRecipient(value: unknown): value is ProjectCapabilityAuthoringRecipient {
  return typeof value === 'string'
    && (PROJECT_CAPABILITY_AUTHORING_RECIPIENTS as readonly string[]).includes(value);
}

/** Plain user-facing recipient name for the connected engine planner — never hard-coded to one vendor. */
export const PROJECT_CAPABILITY_AUTHORING_RECIPIENT_NAMES: Readonly<Record<ProjectCapabilityAuthoringRecipient, string>> = Object.freeze({
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  'codex-cli': 'OpenAI via Codex',
  'claude-cli': 'Anthropic via Claude',
  'agy-cli': 'Google via Antigravity',
});

export function capabilityAuthoringRecipientDisplayName(recipient: ProjectCapabilityAuthoringRecipient): string {
  return PROJECT_CAPABILITY_AUTHORING_RECIPIENT_NAMES[recipient];
}

export const PROJECT_CAPABILITY_AUTHORING = Object.freeze({
  version: 'project-capability-authoring-v1',
  path: 'capability/author',
  calls: 4,
  reserveMicros: 350_000,
  capMicros: 1_400_000,
  milliseconds: 600_000,
  previewEdge: 256,
  previewBytes: 256 * 1024,
  maxSamples: 8,
  wireBytes: 2 * 1024 * 1024,
  maxSourceBytes: 16_384,
  maxLanguageReferenceChars: 8_192,
  maxSentenceChars: 240,
});
