/**
 * Which sandbox image `npm run engine` runs (docs/adr/0223-draft-npm-run-engine-prefers-the-newest-installed-lama.md).
 *
 * An image named on the command line is always used as given. Otherwise a saved or default image without local LaMa
 * inpainting is replaced by the newest installed image of our own repository whose inpaint label names the supported
 * helper exactly; nothing is pulled, and no other repository is ever picked on the engine's own initiative.
 */
import { GENERAL_IMAGE_DOCKER_IMAGE } from './dockerRunner';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_INPAINT_IMAGE_LABEL } from './pythonToolContext';
import { parseToolkitInspect, TOOLKIT_INSPECT_FORMAT } from './toolkitInspect';

export const GENERAL_IMAGE_TOOLKIT_REPOSITORY = 'gimpshop/general-image-worker';

/** One local image: `repository:tag`, its creation time as Docker reports it, and its inpaint label if any. */
export interface LocalToolkitImage { readonly reference: string; readonly created: string; readonly inpaintLabel?: string }

export interface ToolkitImageChoice {
  readonly image: string;
  readonly from: 'command line' | 'saved settings' | 'default' | 'newest local LaMa image';
  readonly lama: boolean;
  readonly autoSelected: boolean;
  /** Why the engine picked a different image than the configured one; null when it did not. */
  readonly note: string | null;
  /** Set when the image that will run has no local LaMa inpainting. */
  readonly warning: string | null;
}

function repositoryOf(reference: string): { repository: string; tag: string } | null {
  const colon = reference.lastIndexOf(':');
  if (colon <= reference.lastIndexOf('/') || reference.includes('@')) return null;
  return { repository: reference.slice(0, colon), tag: reference.slice(colon + 1) };
}

const hasLama = (image: LocalToolkitImage | undefined): boolean => image?.inpaintLabel === GENERAL_IMAGE_INPAINT_HELPER_REVISION;
const createdMs = (image: LocalToolkitImage): number => { const ms = Date.parse(image.created); return Number.isFinite(ms) ? ms : -Infinity; };

/** The newest qualified image of our repository: exact repository, a real tag, exact label. */
export function newestLamaToolkitImage(localImages: readonly LocalToolkitImage[]): LocalToolkitImage | null {
  const candidates = localImages.filter(image => {
    const parsed = repositoryOf(image.reference);
    return parsed !== null && parsed.repository === GENERAL_IMAGE_TOOLKIT_REPOSITORY && parsed.tag !== '<none>' && hasLama(image);
  });
  candidates.sort((a, b) => createdMs(b) - createdMs(a) || (a.reference < b.reference ? 1 : a.reference > b.reference ? -1 : 0));
  return candidates[0] ?? null;
}

const LAMA_LABEL = `${GENERAL_IMAGE_INPAINT_IMAGE_LABEL}=${GENERAL_IMAGE_INPAINT_HELPER_REVISION}`;

/**
 * Pure choice. `configuredImage` is the docker-image after saved settings were merged (null: none), and
 * `commandLineImage` is the one the command line itself gave (null: none). `localImages` must include the configured
 * image when it is installed, so its label is known.
 */
export function chooseToolkitImage(input: Readonly<{ commandLineImage: string | null; configuredImage: string | null; localImages: readonly LocalToolkitImage[] }>): ToolkitImageChoice {
  const configured = input.commandLineImage ?? input.configuredImage ?? GENERAL_IMAGE_DOCKER_IMAGE;
  const from = input.commandLineImage !== null ? 'command line' : input.configuredImage !== null ? 'saved settings' : 'default';
  const configuredLama = hasLama(input.localImages.find(image => image.reference === configured));
  if (configuredLama) return { image: configured, from, lama: true, autoSelected: false, note: null, warning: null };
  const newest = newestLamaToolkitImage(input.localImages);
  if (newest && from !== 'command line') {
    return {
      image: newest.reference, from: 'newest local LaMa image', lama: true, autoSelected: true, warning: null,
      note: `Using ${newest.reference}, the newest installed image with local LaMa inpainting, instead of the ${from} image ${configured}, which has none. Set docker-image in the engine settings to make this the saved choice, or pass --docker-image to run a specific image.`,
    };
  }
  const instead = newest ? ` ${newest.reference} has it and is used when --docker-image is not given.` : ` No installed ${GENERAL_IMAGE_TOOLKIT_REPOSITORY} image is labelled ${LAMA_LABEL}.`;
  return { image: configured, from, lama: false, autoSelected: false, note: null, warning: `Warning: ${configured} has no local LaMa inpainting, so removals cannot use local LaMa fill.${instead}` };
}

type Command = (file: string, args: readonly string[]) => Promise<string>;
const LIST_INSPECT_FORMAT = `{{.Created}} ${TOOLKIT_INSPECT_FORMAT}`;

/**
 * Reads every tagged image of our repository plus the configured image (whatever its repository), each with its
 * creation time and inpaint label. A runtime that does not answer yields what could be read, possibly nothing.
 */
export async function localToolkitImages(socket: string, configuredImage: string | null, command: Command): Promise<LocalToolkitImage[]> {
  const host = ['--host', `unix://${socket}`];
  const listed = await command('docker', [...host, 'image', 'ls', GENERAL_IMAGE_TOOLKIT_REPOSITORY, '--format', '{{.Repository}}:{{.Tag}}'])
    .then(out => out.split('\n').map(line => line.trim()).filter(line => line.length > 0 && !line.endsWith(':<none>')), () => []);
  const references = [...new Set([...listed, configuredImage ?? GENERAL_IMAGE_DOCKER_IMAGE])];
  const inspected = await Promise.all(references.map(async (reference): Promise<LocalToolkitImage | null> => {
    const out = await command('docker', [...host, 'image', 'inspect', '--format', LIST_INSPECT_FORMAT, reference]).catch(() => null);
    if (out === null) return null;
    const [created, ...rest] = out.trim().split(/\s+/);
    const { imageId, inpaintRegion } = parseToolkitInspect(rest.join(' '));
    if (!created || !imageId) return null;
    return { reference, created, ...(inpaintRegion ? { inpaintLabel: inpaintRegion } : {}) };
  }));
  return inspected.filter((image): image is LocalToolkitImage => image !== null);
}
