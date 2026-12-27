/** A set Keep's way back; giving an edit to a project's other photos shares it. */
export {
  findArchivedHeadVersion,
  PROJECT_REVERT_LINK_CHANGED_NOTE as ASK_SET_REVERT_LINK_CHANGED_NOTE,
  projectArchiveLookupCount as askSetArchiveLookupCount,
  projectLinkedRevertCheckCount as askSetLinkedRevertCheckCount,
  projectRevertLinkHoldsOriginal as askSetRevertLinkHoldsOriginal,
  projectRevertLinkVerifiedFile as askSetRevertLinkVerifiedFile,
  planProjectHeadRevert as planAskSetProjectRevert,
} from '@/lib/library/projectHeadRevert';
export type {
  ProjectHeadRevertReceipt as AskSetProjectRevertReceipt,
  ProjectHeadRevertRefusal as AskSetProjectRevertRefusal,
  ProjectHeadRevertPlan as AskSetProjectRevertPlan,
} from '@/lib/library/projectHeadRevert';
