/**
 * CR9 § 3B — every sentence the rollout says, in one place.
 *
 * They live here rather than inline for the reason the repo's copy modules
 * always give: a promise a person reads is a contract, and a contract needs
 * one owner and one test. Three of them carry weight beyond phrasing:
 *
 * - The body sentence names the Library version FIRST, before the count,
 *   because the version is what makes the count safe to agree to.
 * - The queued acknowledgement says the tab must stay open. Nothing here runs
 *   in a service worker, on a server, or while the device sleeps, and copy
 *   that implied otherwise would be the most expensive kind of lie.
 * - The empty and expiry sentences both end in what to do next, so a refusal
 *   is never a dead end.
 *
 * Every string is in en-GB sentence case with typographic quotes, matching the
 * surrounding Agent Run surface.
 */

export const PROJECT_LOOK_ROLLOUT_COPY_V1 = Object.freeze({
  heading: 'Do This to the Rest',
  capacity: 'Checking Library space and saved versions…',
  authorityPending: 'Checking whether this project uses Cloud backup. Do This to the Rest is available only for projects confirmed local-only.',
  rehearsalLoading: 'Preparing the actual look on these photos…',
  selectionEmpty: 'Include at least one photo to continue.',
  selectionBinding: 'Checking this reviewed selection…',
  overflow: (title: string) => `“${title}” is outside this 23-photo rollout and will not be added when another photo is excluded.`,
  empty: 'No other photo can run with a saved version. Use Automate Project to review a different path.',
  expired: 'This rollout permission expired. Keep a fresh canary result before trying again.',
  /*
   * The one sentence CR9's § 3B list did not anticipate: the durable job could
   * not be written. It says plainly that nothing was granted, because a person
   * who has just pressed a counted button needs to know the count did not
   * start — "queued" and "refused" are the only two honest answers to a press.
   */
  queueFailed:
    'This rollout could not be queued on this device. Nothing was changed and no photo was granted.',
});

/** `This kept look can run on the other <N> photos in “<project>”. …` */
export function projectLookRolloutBodySentenceV1(count: number, projectName: string): string {
  return `This kept look can run on the other ${count.toString()} ${count === 1 ? 'photo' : 'photos'} in “${projectName}”. `
    + 'Each runnable photo gets a Library version before it changes.';
}

/** The primary button. Its accessible name contains the exact count. */
export function projectLookRolloutPrimaryLabelV1(count: number): string {
  return `Do this to the other ${count.toString()}`;
}

export function projectLookRolloutPendingLabelV1(count: number): string {
  return `Queueing ${count.toString()} ${count === 1 ? 'Photo' : 'Photos'}…`;
}

/** The button's description: version first, local only, tab open. */
export function projectLookRolloutPrimaryDescriptionV1(count: number): string {
  return `Each of the ${count.toString()} ${count === 1 ? 'photo' : 'photos'} gets a Library version before it changes. `
    + 'Everything runs locally in this tab, which must stay open.';
}

/** `Not included: “<clause>” was not completed on the canary.` */
export function projectLookRolloutUnservedClauseSentenceV1(clause: string): string {
  return `Not included: “${clause}” was not completed on the canary.`;
}

export function projectLookRolloutVersionSlotsFullSentenceV1(name: string): string {
  return `Version slots full — delete a saved version before running “${name}”.`;
}

export function projectLookRolloutNonSnapshotSentenceV1(name: string): string {
  return `“${name}” is not a saved Library snapshot and will be skipped.`;
}

export function projectLookRolloutOpenTabSentenceV1(name: string): string {
  return `Close “${name}” in every editor tab before including it.`;
}

export function projectLookRolloutCapacitySentenceV1(name: string): string {
  return `There is not enough local storage for an editable version of “${name}”.`;
}

export function projectLookRolloutCloudRefusalSentenceV1(projectName: string): string {
  return `Do This to the Rest is not available while “${projectName}” uses Cloud backup.`;
}

/** `<N> photos queued locally. Keep this tab open; reload or sleep pauses the rollout.` */
export function projectLookRolloutQueuedSentenceV1(count: number): string {
  return `${count.toString()} ${count === 1 ? 'photo' : 'photos'} queued locally. `
    + 'Keep this tab open; reload or sleep pauses the rollout.';
}

/** The skip reasons the preflight produces, as the sentences a person reads. */
export type ProjectLookRolloutSkipReasonV1 =
  | 'not-a-snapshot'
  | 'version-slots-full'
  | 'open-in-editor'
  | 'cloud-backup'
  | 'storage-capacity'
  | 'excluded-by-operator';

export function projectLookRolloutSkipSentenceV1(
  reason: ProjectLookRolloutSkipReasonV1,
  name: string,
  projectName: string,
): string {
  switch (reason) {
    case 'not-a-snapshot': return projectLookRolloutNonSnapshotSentenceV1(name);
    case 'version-slots-full': return projectLookRolloutVersionSlotsFullSentenceV1(name);
    case 'open-in-editor': return projectLookRolloutOpenTabSentenceV1(name);
    case 'storage-capacity': return projectLookRolloutCapacitySentenceV1(name);
    case 'cloud-backup': return projectLookRolloutCloudRefusalSentenceV1(projectName);
    case 'excluded-by-operator': return `“${name}” will be skipped.`;
  }
}
