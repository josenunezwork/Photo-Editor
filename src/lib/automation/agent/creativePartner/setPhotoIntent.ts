import type { AskSetCompiledIntent } from './setRequestCompiler';

/** The set's request as it reads for one photo: a measured match gives each photo a background and framing of its own. */
export function intentForPhoto(intent: AskSetCompiledIntent, projectRefId: string | null | undefined): AskSetCompiledIntent {
  return intent.photoFills ? { ...intent, backgroundFill: (projectRefId && intent.photoFills[projectRefId]) || null } : intent;
}
