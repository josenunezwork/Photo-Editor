import type { PhotoPeopleCheck } from '@/automationRuntime/generalImage/generalImageLocalGeometry';

/** The project run's people check, loaded when a cut-out first asks. */
export const photoPeopleCheck: PhotoPeopleCheck = async (photo, signal) =>
  (await import('@/ui/projects/marketplace-batch-lazy/subjectCutout')).photoShowsPeople(photo, signal);
