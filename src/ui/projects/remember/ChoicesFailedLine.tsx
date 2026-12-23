import { useChoicesFailed } from '@/ui/projects/choiceNews';
import { REMEMBER_COPY } from './rememberCopy';

/** Says that the person's last choice did not reach the project record, until a later one does. */
export function ChoicesFailedLine({ project }: { readonly project: { readonly id: string; readonly createdAt: number } }) {
  return useChoicesFailed(project)
    ? <p className="mt-1.5 px-0.5 text-[12px] text-secondary" data-choices-failed="true" role="status">{REMEMBER_COPY.choiceFailed}</p> : null;
}
