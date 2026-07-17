import { AppShell } from '@/ui/layout/AppShell';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';

export default function App() {
  return (
    <HostedAccessGate>
      <AppShell />
    </HostedAccessGate>
  );
}
