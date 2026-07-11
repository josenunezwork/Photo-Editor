import { readFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';

import type { OpenAiAutomationImageContext } from '../src/lib/automation/openaiHarness';

function imageMimeType(filePath: string): string {
  const extension = extname(filePath).toLowerCase();

  if (extension === '.png') {
    return 'image/png';
  }

  if (extension === '.jpg' || extension === '.jpeg') {
    return 'image/jpeg';
  }

  if (extension === '.webp') {
    return 'image/webp';
  }

  throw new Error('--image supports PNG, JPEG, or WebP files.');
}

export function imageContextFromPath(filePath: string): OpenAiAutomationImageContext {
  const resolvedPath = resolve(process.cwd(), filePath);
  const bytes = readFileSync(resolvedPath);

  return {
    detail: 'low',
    imageUrl: 'data:' + imageMimeType(resolvedPath) + ';base64,' + bytes.toString('base64'),
    label: basename(resolvedPath) + ' CLI image',
  };
}
