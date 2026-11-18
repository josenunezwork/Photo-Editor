/**
 * The one place the reviewed rectangle count for a marked region is written down.
 *
 * ADR 0088's proof-rule ceilings table uses this import for the marked-region
 * rule so the approved limit lives with the other spatial bounds.
 *
 * Eight rectangles is the reviewed envelope: enough for the fill, cover and
 * regional-blur goals a person marks by hand, and few enough that every one of
 * them is on screen at review. Widening this is a safety decision, not a
 * refactor.
 *
 * This is a number, not authority. Importing it grants nothing.
 */
export const LOCAL_REGION_CLEANUP_MAX_REGIONS = 8;
