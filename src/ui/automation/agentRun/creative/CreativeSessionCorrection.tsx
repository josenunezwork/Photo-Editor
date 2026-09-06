import type { CreativeSessionViewV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CREATIVE_CONTROL_CLASS, CREATIVE_SESSION_COPY as COPY } from './creativeSessionCopy';

export function CreativeSessionCorrection({ view, disabled, onDirection }: {
  readonly view: CreativeSessionViewV1;
  readonly disabled: boolean;
  readonly onDirection: (direction: 'less' | 'more') => void;
}) {
  if (!view.displayedBinding || view.regionStatus !== 'accepted') return null;
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className={CREATIVE_CONTROL_CLASS} disabled={disabled || !view.actions.less.enabled} onClick={() => onDirection('less')}>{COPY.less}</button>
      <button type="button" className={CREATIVE_CONTROL_CLASS} disabled={disabled || !view.actions.more.enabled} onClick={() => onDirection('more')}>{COPY.more}</button>
    </div>
  );
}
