import type { Front } from '@/lib/automation/programBox/programBox';

/**
 * The front of the lines that the app's Ask speaks. Every door reads it here and hands it on: the guide, the size a photo is shown at, what a place
 * counts and what the box takes a program for go together, so a door that says it for one of them alone would lay a result in the wrong place.
 */
export const ASK_FRONT: Front = 3;
