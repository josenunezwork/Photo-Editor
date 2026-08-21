import type { AgentImageInspectionPixels } from '@/lib/automation/agent/agentImageInspection';
import { sha256Bytes } from '@/lib/automation/core';
import { mulberry32 } from '@/lib/patchMatch';

export const AGENT_BENCHMARK_FIXTURE_V1 = 'agent-benchmark-fixture-v1';
export const AGENT_BENCHMARK_FIXTURE_MAX_WIDTH = 128;
export const AGENT_BENCHMARK_FIXTURE_MAX_HEIGHT = 96;

export type AgentBenchmarkFixtureIdV1 =
  | 'flat-mid-gray'
  | 'linear-luma-ramp'
  | 'two-tone-split'
  | 'checker-8'
  | 'warm-cast-ramp'
  | 'cool-cast-ramp'
  | 'low-contrast-midtones'
  | 'clipped-highlights'
  | 'seeded-luma-noise'
  | 'center-alpha-hole'
  | 'primary-blocks'
  | 'radial-falloff';

export interface AgentBenchmarkFixtureSpecV1 {
  readonly id: AgentBenchmarkFixtureIdV1;
  readonly width: number;
  readonly height: number;
  readonly seed: number;
}

function fixture(
  id: AgentBenchmarkFixtureIdV1,
  width: number,
  height: number,
  seed: number,
): AgentBenchmarkFixtureSpecV1 {
  return Object.freeze({ id, width, height, seed });
}

export const AGENT_BENCHMARK_FIXTURES_V1: readonly AgentBenchmarkFixtureSpecV1[] = Object.freeze([
  fixture('flat-mid-gray', 96, 64, 0x0000_0001),
  fixture('linear-luma-ramp', 128, 64, 0x0000_0002),
  fixture('two-tone-split', 96, 64, 0x0000_0003),
  fixture('checker-8', 96, 64, 0x0000_0004),
  fixture('warm-cast-ramp', 128, 64, 0x0000_0005),
  fixture('cool-cast-ramp', 128, 64, 0x0000_0006),
  fixture('low-contrast-midtones', 96, 64, 0x0000_0007),
  fixture('clipped-highlights', 128, 64, 0x0000_0008),
  fixture('seeded-luma-noise', 96, 64, 0x5eed_10aa),
  fixture('center-alpha-hole', 96, 64, 0x0000_000a),
  fixture('primary-blocks', 96, 64, 0x0000_000b),
  fixture('radial-falloff', 96, 96, 0x0000_000c),
]);

const FIXTURES_BY_ID = new Map<AgentBenchmarkFixtureIdV1, AgentBenchmarkFixtureSpecV1>(
  AGENT_BENCHMARK_FIXTURES_V1.map((spec) => [spec.id, spec]),
);

function byte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function assertFixtureSpec(spec: AgentBenchmarkFixtureSpecV1): void {
  if (!Number.isSafeInteger(spec.width) || spec.width < 1 || spec.width > AGENT_BENCHMARK_FIXTURE_MAX_WIDTH
    || !Number.isSafeInteger(spec.height) || spec.height < 1 || spec.height > AGENT_BENCHMARK_FIXTURE_MAX_HEIGHT
    || !Number.isSafeInteger(spec.seed) || spec.seed < 0 || spec.seed > 0xffff_ffff
    || !FIXTURES_BY_ID.has(spec.id)) {
    throw new RangeError('Invalid agent benchmark fixture specification.');
  }
}

function rampValue(x: number, width: number): number {
  return 16 + Math.round((x / Math.max(1, width - 1)) * 224);
}

export function renderAgentBenchmarkFixtureV1(
  spec: AgentBenchmarkFixtureSpecV1,
): AgentImageInspectionPixels {
  assertFixtureSpec(spec);
  const { id, width, height } = spec;
  const data = new Uint8Array(width * height * 4);
  const random = id === 'seeded-luma-noise' ? mulberry32(spec.seed) : null;
  const holeLeft = Math.floor(width / 4);
  const holeRight = Math.ceil((width * 3) / 4);
  const holeTop = Math.floor(height / 4);
  const holeBottom = Math.ceil((height * 3) / 4);
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const maxDistance = Math.hypot(centerX, centerY) || 1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let red = 128;
      let green = 128;
      let blue = 128;
      let alpha = 255;
      const ramp = rampValue(x, width);

      if (id === 'linear-luma-ramp') red = green = blue = ramp;
      if (id === 'two-tone-split') red = green = blue = x < width / 2 ? 40 : 215;
      if (id === 'checker-8') red = green = blue = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0 ? 24 : 232;
      if (id === 'warm-cast-ramp') {
        red = byte(ramp + 28);
        green = ramp;
        blue = byte(ramp - 28);
      }
      if (id === 'cool-cast-ramp') {
        red = byte(ramp - 28);
        green = ramp;
        blue = byte(ramp + 28);
      }
      if (id === 'low-contrast-midtones') red = green = blue = 96 + ((x + y) % 65);
      if (id === 'clipped-highlights') {
        const value = x >= Math.floor(width * 0.7) ? 255 : ramp;
        red = green = blue = value;
      }
      if (id === 'seeded-luma-noise') {
        const value = byte(128 + ((random?.() ?? 0.5) - 0.5) * 72);
        red = green = blue = value;
      }
      if (id === 'center-alpha-hole') {
        alpha = x >= holeLeft && x < holeRight && y >= holeTop && y < holeBottom ? 0 : 255;
      }
      if (id === 'primary-blocks') {
        const band = Math.min(2, Math.floor((x * 3) / width));
        red = band === 0 ? 255 : 0;
        green = band === 1 ? 255 : 0;
        blue = band === 2 ? 255 : 0;
      }
      if (id === 'radial-falloff') {
        const distance = Math.hypot(x - centerX, y - centerY);
        red = green = blue = byte(235 - 180 * Math.min(1, distance / maxDistance));
      }

      const offset = (y * width + x) * 4;
      data[offset] = red;
      data[offset + 1] = green;
      data[offset + 2] = blue;
      data[offset + 3] = alpha;
    }
  }

  return Object.freeze({ width, height, data });
}

export function agentBenchmarkFixtureById(
  id: AgentBenchmarkFixtureIdV1,
): AgentBenchmarkFixtureSpecV1 {
  const found = FIXTURES_BY_ID.get(id);
  if (!found) throw new RangeError(`Unknown agent benchmark fixture: ${String(id)}`);
  return found;
}

export function agentBenchmarkFixtureDigestV1(
  pixels: AgentImageInspectionPixels,
): Promise<string> {
  return sha256Bytes(pixels.data);
}
