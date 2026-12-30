import type { CanonicalScreenshotName } from '../../docs-screenshot-manifest';
import type { Picture } from '../picture';
import { around } from './around';
import { clips } from './clips';
import { editing } from './editing';

export const PICTURES: Readonly<Record<CanonicalScreenshotName, Picture>> = { ...editing, ...around, ...clips };
