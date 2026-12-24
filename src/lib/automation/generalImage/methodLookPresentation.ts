import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from './methodProtocol';
import {
  KEEP_SIZE_MIN_FILL,
  type GeneralImageMethodLogos,
  type GeneralImageMethodMarginText,
  type GeneralImageMethodWhenTooSmall,
} from './methodRecipeTypes';
import type { GeneralImageMethodVersion } from './methodTypes';

/** Updates a look version's optional logo, enlargement, small-photo, and margin-text fields and recomputes its content digest. */
export async function withLookPresentation(
  version: GeneralImageMethodVersion,
  options: {
    readonly logos?: GeneralImageMethodLogos | null;
    readonly maxEnlargement?: number | null;
    readonly whenTooSmall?: GeneralImageMethodWhenTooSmall | null;
    readonly keepSizeMinFill?: number | null;
    readonly marginText?: GeneralImageMethodMarginText | null;
  },
): Promise<GeneralImageMethodVersion> {
  if (version.definition.schema !== 'general-image-method-v6') {
    throw new Error('Only general-image-method-v6 looks support on-device presentation options.');
  }
  const {
    logos: prevLogos,
    maxEnlargement: prevMax,
    whenTooSmall: prevSmall,
    keepSizeMinFill: prevKeepSizeMinFill,
    marginText: prevMarginText,
    ...artifactBase
  } = version.definition.artifact;
  const nextLogos = options.logos === undefined ? prevLogos : options.logos ?? undefined;
  const nextMax = options.maxEnlargement === undefined ? prevMax : options.maxEnlargement ?? undefined;
  const nextSmall = options.whenTooSmall === undefined ? prevSmall : options.whenTooSmall ?? undefined;
  const nextKeepSizeMinFill = options.keepSizeMinFill !== undefined
    ? options.keepSizeMinFill ?? undefined
    : nextSmall === 'keep-size'
      ? (prevKeepSizeMinFill ?? KEEP_SIZE_MIN_FILL)
      : undefined;
  const nextMarginText = options.marginText === undefined ? prevMarginText : options.marginText ?? undefined;
  const definition = parseStoredGeneralImageMethodDefinition({
    ...version.definition,
    artifact: {
      ...artifactBase,
      ...(nextLogos !== undefined ? { logos: nextLogos } : {}),
      ...(nextMax !== undefined ? { maxEnlargement: nextMax } : {}),
      ...(nextSmall !== undefined ? { whenTooSmall: nextSmall } : {}),
      ...(nextKeepSizeMinFill !== undefined ? { keepSizeMinFill: nextKeepSizeMinFill } : {}),
      ...(nextMarginText !== undefined ? { marginText: nextMarginText } : {}),
    },
  });
  if (!definition) throw new Error('The updated look settings are invalid.');
  const contentDigest = await digestGeneralImageMethodDefinition(definition);
  const updated = parseStoredGeneralImageMethodVersion({ ...version, contentDigest, definition });
  if (!updated) throw new Error('The updated look version could not be validated.');
  return updated;
}
