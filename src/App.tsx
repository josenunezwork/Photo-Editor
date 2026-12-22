import { AppShell } from '@/ui/layout/AppShell';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';

export default function App() {
  return (
    // The one tooltip provider for the whole app: hub, editor, Ask and the hosted gate's screens.
    <TooltipProvider>
      <HostedAccessGate>
        <AppShell />
      </HostedAccessGate>
    </TooltipProvider>
  );
}
