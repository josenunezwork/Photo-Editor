/**
 * Which sandbox image `npm run engine` runs (docs/adr/0223-draft-npm-run-engine-prefers-the-newest-installed-lama.md).
 *
 * An image named on the command line is always used as given. Otherwise a saved or default image without local LaMa
 * inpainting is replaced by the newest installed image of our own repository whose inpaint label names the supported
 * helper exactly; nothing is pulled, and no other repository is ever picked on the engine's own initiative. When
 * nothing names an image and the default one is not installed, the newest installed image of our repository is used.
 */
import { GENERAL_IMAGE_DOCKER_IMAGE } from './dockerRunner';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_INPAINT_IMAGE_LABEL, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } from './pythonToolContext';
import { parseToolkitInspect, TOOLKIT_INSPECT_FORMAT } from './toolkitInspect';

export const GENERAL_IMAGE_TOOLKIT_REPOSITORY = 'gimpshop/general-image-worker';
/** What `npm run engine:setup-fill` (setupFill.ts) downloads for the fill model; Dockerfile.lama pins the file and its hash. */
export const FILL_MODEL_DOWNLOAD = Object.freeze({ size: 'about 204 MB', source: 'huggingface.co (michaelgold/big-lama)' });
const SETUP_FILL_SENTENCE = `To add it, run: npm run engine:setup-fill (it downloads ${FILL_MODEL_DOWNLOAD.size}).`;

/** One local image: `repository:tag`, its creation time as Docker reports it, its id, and its inpaint label if any. */
export interface LocalToolkitImage { readonly reference: string; readonly created: string; readonly imageId?: string; readonly inpaintLabel?: string }

export interface ToolkitImageChoice {
  readonly image: string;
  readonly from: 'command line' | 'saved settings' | 'default' | 'newest local LaMa image' | 'newest local image';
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

/** The newest image of our repository: exact repository and a real tag. */
function newestToolkitImage(localImages: readonly LocalToolkitImage[]): LocalToolkitImage | null {
  const candidates = localImages.filter(image => {
    const parsed = repositoryOf(image.reference);
    return parsed !== null && parsed.repository === GENERAL_IMAGE_TOOLKIT_REPOSITORY && parsed.tag !== '<none>';
  });
  candidates.sort((a, b) => createdMs(b) - createdMs(a) || (a.reference < b.reference ? 1 : a.reference > b.reference ? -1 : 0));
  return candidates[0] ?? null;
}

/** The newest qualified image of our repository: as above, with the exact inpaint label. */
export function newestLamaToolkitImage(localImages: readonly LocalToolkitImage[]): LocalToolkitImage | null {
  return newestToolkitImage(localImages.filter(hasLama));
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
  const other = from === 'default' && !input.localImages.some(image => image.reference === configured) ? newestToolkitImage(input.localImages) : null;
  const image = other?.reference ?? configured;
  const instead = newest ? ` ${newest.reference} has it and is used when --docker-image is not given.` : ` No installed ${GENERAL_IMAGE_TOOLKIT_REPOSITORY} image is labelled ${LAMA_LABEL}. ${SETUP_FILL_SENTENCE}`;
  return {
    image, from: other ? 'newest local image' : from, lama: false, autoSelected: other !== null,
    note: other ? `Using ${image}, the newest installed sandbox image, because the default ${configured} is not installed.` : null,
    warning: `Warning: ${image} has no local LaMa inpainting, so removals cannot use local LaMa fill.${instead}`,
  };
}

type Command = (file: string, args: readonly string[]) => Promise<string>;

/** What the named helpers import: the packages of requirements.lock, and our own modules beside bootstrap.py. */
const HELPER_MODULES = ['numpy', 'scipy', 'PIL', 'pymatting', 'numba', 'matting', 'compositing', 'perspective', 'appearance'] as const;
const HELPER_PROBE = `import importlib.util as u
missing = [n for n in ${JSON.stringify(HELPER_MODULES)} if u.find_spec(n) is None]
print("missing: " + ", ".join(missing) if missing else "${GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION}")`;

/**
 * Whether a local image holds everything the named helpers import. An image built before those packages were added
 * still runs the planner's own programs, so its tag alone proves nothing. Looks inside one short container that has no
 * network, no host files and no write access; it never pulls. Any failure means no.
 */
export async function imageHoldsHelpers(socket: string, image: LocalToolkitImage, command: Command): Promise<boolean> {
  if (!image.imageId) return false;
  const out = await command('docker', ['--host', `unix://${socket}`, 'run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--memory', '512m', '--pids-limit', '32', '--user', '65534:65534',
    '--workdir', '/opt/gimpshop', '--entrypoint', 'python', image.imageId, '-c', HELPER_PROBE]).catch(() => '');
  return out.trim() === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION;
}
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
    return { reference, created, imageId, ...(inpaintRegion ? { inpaintLabel: inpaintRegion } : {}) };
  }));
  return inspected.filter((image): image is LocalToolkitImage => image !== null);
}
