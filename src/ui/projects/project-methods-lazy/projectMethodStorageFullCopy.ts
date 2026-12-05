/**
 * Words for photos a run could not prepare because prepared results filled their room on this device.
 *
 * Contract: nothing here names an action the screen does not offer. Freeing room is not built yet, so
 * the fix line says what happened and that the photos are untouched.
 */
export const PROJECT_METHOD_STORAGE_FULL_GROUP = Object.freeze({
  title: 'Not prepared: no room left',
  fix: 'Prepared results from other runs filled the room on this device. These photos and their originals are unchanged.',
});
