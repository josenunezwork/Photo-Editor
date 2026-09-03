import type { ReactNode } from 'react';

interface AgentRunSettingsRegionProps {
  readonly agentRunSettings: ReactNode;
  readonly presentation: 'boxed' | 'workspace';
}

export function AgentRunSettingsRegion({
  agentRunSettings,
  presentation,
}: AgentRunSettingsRegionProps) {
  return (
    <div
      className={
        presentation === 'workspace'
          ? 'border-t border-border p-4'
          : 'contents'
      }
    >
      {agentRunSettings}
    </div>
  );
}
