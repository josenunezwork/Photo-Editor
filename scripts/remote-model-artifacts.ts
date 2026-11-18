/**
 * Model files the browser fetches on first use instead of shipping them in the build, each pinned to an immutable
 * revision URL and its SHA-256. The runtime re-checks the hash before compiling; this list is the build-side half:
 * an emitted script may name only these model URLs, and only from the first-use segmentation root, so no entry, boot
 * or install-precached chunk can start a model download.
 */
export const APPROVED_REMOTE_MODEL_ARTIFACTS: Readonly<Record<string, string>> = Object.freeze({
  'https://huggingface.co/litert-community/DIS-ISNet-LiteRT/resolve/1b966dbe2f33bd5ca1299cf94fbab59265210b6b/dis.tflite':
    '0c3c93b6a2a65e7c69137ec82596944e6bfb97d982c75bab03acb0738dbaa087',
});
export const REMOTE_MODEL_ROOT = 'segmentation-lazy/';
const REMOTE_MODEL_URL = /https?:\/\/[^\s"'`<>]+?\.(?:tflite|onnx|task|safetensors)(?:[/?#][^\s"'`<>]*)?(?=$|[\s"'`<>])/gu;

export function evaluateRemoteModelArtifacts(artifacts: Readonly<Record<string, string>>): string[] {
  const errors: string[] = [];
  for (const [path, source] of Object.entries(artifacts)) {
    const normalizedPath = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
    for (const [url] of source.matchAll(REMOTE_MODEL_URL)) {
      if (!Object.hasOwn(APPROVED_REMOTE_MODEL_ARTIFACTS, url)) errors.push(`Production artifact ${path} names an unapproved remote model file: ${url}`);
      else if (!normalizedPath.startsWith(REMOTE_MODEL_ROOT)) errors.push(`Production artifact ${path} names the first-use model ${url} outside ${REMOTE_MODEL_ROOT}; only that root may start its download.`);
    }
  }
  return errors;
}
