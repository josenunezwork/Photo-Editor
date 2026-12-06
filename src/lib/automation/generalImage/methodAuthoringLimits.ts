/** Who may receive the sample previews of a look. */
export const PROJECT_METHOD_AUTHORING_RECIPIENTS = Object.freeze(['openai', 'codex-cli', 'agy-cli'] as const);
export type ProjectMethodAuthoringRecipient = typeof PROJECT_METHOD_AUTHORING_RECIPIENTS[number];

export function isProjectMethodAuthoringRecipient(value: unknown): value is ProjectMethodAuthoringRecipient {
  return typeof value === 'string' && (PROJECT_METHOD_AUTHORING_RECIPIENTS as readonly string[]).includes(value);
}

/** The same wording capability authoring shows for each recipient; the consent sentence names it. */
export const PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES: Readonly<Record<ProjectMethodAuthoringRecipient, string>> = Object.freeze({
  openai: 'OpenAI',
  'codex-cli': 'OpenAI via Codex',
  'agy-cli': 'Google via Antigravity',
});

/** `recipient` is the one a worker status without a recipient means, so an older worker still reads as OpenAI. */
export const PROJECT_METHOD_AUTHORING = Object.freeze({ version: 'project-method-authoring-v1', path: 'method/author', recipient: 'openai',
  recipients: PROJECT_METHOD_AUTHORING_RECIPIENTS, recipientNames: PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES,
  calls: 4, reserveMicros: 500_000, capMicros: 2_000_000, milliseconds: 1_200_000, previewEdge: 1024, previewBytes: 2 * 1024 * 1024, wireBytes: 11 * 1024 * 1024 });

/** A signed-in CLI bills its own subscription: each step holds a nominal reservation and settles at zero. */
export const PROJECT_METHOD_AUTHORING_SUBSCRIPTION_RESERVE_MICROS = 1_000;

export function isSubscriptionMethodAuthoringRecipient(recipient: ProjectMethodAuthoringRecipient): boolean {
  return recipient !== 'openai';
}

export function projectMethodAuthoringReserveMicros(recipient: ProjectMethodAuthoringRecipient): number {
  return isSubscriptionMethodAuthoringRecipient(recipient) ? PROJECT_METHOD_AUTHORING_SUBSCRIPTION_RESERVE_MICROS : PROJECT_METHOD_AUTHORING.reserveMicros;
}
