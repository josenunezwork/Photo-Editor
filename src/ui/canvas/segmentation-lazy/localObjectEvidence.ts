import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { pageObjectSegmentation } from './objectSegmentationClient';

export function browserLocalObjectModel(signal?: AbortSignal): LocalObjectModelPorts {
  return pageObjectSegmentation().model(signal);
}
