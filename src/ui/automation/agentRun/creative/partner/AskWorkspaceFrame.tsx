import type { ReactNode } from 'react';
import type { AskPresentation } from './askPresentationTypes';

export interface AskWorkspaceFrameProps {
  readonly presentation: AskPresentation;
  readonly titleId: string;
  readonly header: ReactNode;
  readonly body: ReactNode;
  readonly decision: ReactNode;
  readonly composer: ReactNode;
}

/** Fixed child positions are deliberate: body/layout changes never reparent the textarea. */
export function AskWorkspaceFrame({ presentation, titleId, header, body, decision, composer }: AskWorkspaceFrameProps) {
  const hidden = presentation === 'sheet-peek' || presentation === 'editor-panels';
  return <section role="region" aria-labelledby={titleId} hidden={hidden} data-ask-experience="true" data-ask-presentation={presentation}
    data-automation-workspace-host="true" className={hidden ? 'hidden' : 'flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-panel'}>
    {header}
    {/* A short visual viewport must scroll rather than collapse status and body controls to zero. */}
    <div className="flex min-h-64 flex-1 flex-col overflow-y-auto overscroll-contain">{body}</div>
    {decision}
    {composer}
  </section>;
}
