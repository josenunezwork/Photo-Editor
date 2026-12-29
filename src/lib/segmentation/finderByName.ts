import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

let lastAnswer = false;

/** Whether this computer can find a thing in a photo by its name: only the Mac app, and only with SAM 3.1 set up. Starts nothing. */
export async function hasFinderByName({ models }: Pick<PlatformHost, 'models'> = getPlatformHost()): Promise<boolean> {
  const status = models && await models.status({}).catch(() => null);
  lastAnswer = status?.ok === true && status.value.available.includes('sam31');
  return lastAnswer;
}

/** The last answer of `hasFinderByName`, for code that cannot wait. */
export const knowsFinderByName = (): boolean => lastAnswer;
