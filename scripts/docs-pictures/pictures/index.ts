import type { CanonicalScreenshotName } from '../../docs-screenshot-manifest';
import type { Picture } from '../picture';
import { around } from './around';
import { clips } from './clips';
import { editing } from './editing';

/** How each picture of the manual is taken. One that a page is promised and nobody takes stops the compiler here. */
export const PICTURES: Readonly<Record<CanonicalScreenshotName, Picture>> = { ...editing, ...around, ...clips };
