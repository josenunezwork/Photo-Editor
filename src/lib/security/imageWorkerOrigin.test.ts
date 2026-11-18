import { describe, expect, it } from 'vitest';
import { generalImageWorkerOrigin } from './imageWorkerOrigin';

describe('local image engine recipient', () => {
  it('keeps the default and supports an explicitly configured isolated loopback port', () => {
    expect(generalImageWorkerOrigin(undefined)).toBe('http://127.0.0.1:48732');
    expect(generalImageWorkerOrigin('37901')).toBe('http://127.0.0.1:37901');
  });
  it('refuses host names, URLs and ambiguous or invalid ports', () => {
    for (const port of ['0', '037901', '65536', '37901/path', 'https://example.com', 'localhost:37901', ' 37901', 37901]) {
      expect(() => generalImageWorkerOrigin(port)).toThrow(TypeError);
    }
  });
});
