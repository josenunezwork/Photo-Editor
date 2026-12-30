import type { AskSetCompiledIntent } from './setRequestCompiler';

/**
 * The set's request as it reads for one photo: a wish said for that photo alone, else the set's own, in which a measured
 * match gives each photo a background and framing of its own.
 */
export function intentForPhoto(intent: AskSetCompiledIntent, projectRefId: string | null | undefined): AskSetCompiledIntent {
  const own = projectRefId ? intent.photoWishes?.[projectRefId] : undefined;
  if (own) return own;
  return intent.photoFills ? { ...intent, backgroundFill: (projectRefId && intent.photoFills[projectRefId]) || null } : intent;
}

/** The set's request with another wish for these photos; every other photo keeps what it was asked for. */
export function withPhotoWish(intent: AskSetCompiledIntent, projectRefIds: readonly string[], wish: AskSetCompiledIntent): AskSetCompiledIntent {
  return Object.freeze({ ...intent, photoWishes: Object.freeze({ ...intent.photoWishes, ...Object.fromEntries(projectRefIds.map(id => [id, wish])) }) });
}
