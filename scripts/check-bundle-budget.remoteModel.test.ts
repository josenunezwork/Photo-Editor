import { describe, expect, it } from 'vitest';
import { PROMPT_OBJECT_MODEL } from '@/lib/segmentation/promptObjectModel';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { APPROVED_REMOTE_MODEL_ARTIFACTS, evaluateRemoteModelArtifacts } from './remote-model-artifacts';

describe('first-use remote model allowlist', () => {
  it('pins exactly the runtime models, by URL and hash', () => {
    const files = Object.values(PROMPT_OBJECT_MODEL.files);
    expect(APPROVED_REMOTE_MODEL_ARTIFACTS).toEqual({
      [SALIENT_OBJECT_MODEL.url]: SALIENT_OBJECT_MODEL.sha256,
      ...Object.fromEntries(files.map((file) => [file.url, file.sha256])),
    });
    for (const url of [SALIENT_OBJECT_MODEL.url, ...files.map((file) => file.url)]) expect(url).toMatch(/\/resolve\/[0-9a-f]{40}\//);
  });

  it('checks the object selector constants file like the model files, not only .tflite', () => {
    const constants = PROMPT_OBJECT_MODEL.files.promptConst.url;
    expect(evaluateRemoteModelArtifacts({ 'segmentation-lazy/prompt-segmentation-abc.js': `fetch("${constants}")` })).toEqual([]);
    expect(evaluateRemoteModelArtifacts({ 'assets/index-abc.js': `fetch("${constants}")` })).toEqual([
      expect.stringContaining('outside segmentation-lazy/'),
    ]);
    expect(evaluateRemoteModelArtifacts({ 'segmentation-lazy/x.js': `fetch("${constants.replace(/resolve\/[0-9a-f]{40}/, 'resolve/main')}")` })).toEqual([
      expect.stringContaining('unapproved remote model file'),
    ]);
  });

  it('admits the approved model URL only from the first-use segmentation root', () => {
    const literal = `const u="${SALIENT_OBJECT_MODEL.url}";`;
    expect(evaluateRemoteModelArtifacts({ 'segmentation-lazy/local-segmentation-abc.js': literal, 'assets/index-abc.js': 'const x = 1;' })).toEqual([]);
    expect(evaluateRemoteModelArtifacts({ 'assets/index-abc.js': literal })).toEqual([
      expect.stringContaining('outside segmentation-lazy/'),
    ]);
  });

  it('refuses any other remote model file, wherever it appears', () => {
    const errors = evaluateRemoteModelArtifacts({
      'segmentation-lazy/local-segmentation-abc.js': 'fetch("https://huggingface.co/someone/model/resolve/main/model.onnx")',
      'assets/vendor-abc.js': 'load("https://example.com/m/RMBG-1.4.tflite")',
      'segmentation-lazy/query.js': `fetch("${SALIENT_OBJECT_MODEL.url}?extra=1")`,
      'segmentation-lazy/suffix.js': `fetch("${SALIENT_OBJECT_MODEL.url}/extra")`,
      // The pinned file under a moving revision is a different, unapproved URL.
      'segmentation-lazy/other-abc.js': `x("${SALIENT_OBJECT_MODEL.url.replace(/resolve\/[0-9a-f]{40}/, 'resolve/main')}")`,
    });
    expect(errors).toHaveLength(5);
    for (const error of errors) expect(error).toContain('unapproved remote model file');
  });
});
