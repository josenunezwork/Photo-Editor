export function gpuBrowserEnabled(env?: Record<string, string | undefined>, platform?: string): boolean;
export function headlessLaunchOptions(options?: {
  args?: readonly string[];
  channel?: string;
  env?: Record<string, string | undefined>;
  platform?: string;
}): { headless: true; channel?: string; args: string[] };
