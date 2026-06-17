import type { AdjustmentNode } from './AdjustmentNode';
import type { BlendMode, LayerType, Point, Size } from './types';

export interface Layer {
  id: string;
  name: string;
  type: LayerType;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;
  offset: Point;
  size: Size;
  hasMask: boolean;
  maskEnabled: boolean;
  effects: AdjustmentNode[];
  parentId: string | null;
  collapsed: boolean;
}

export interface RasterLayerOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  offset?: Point;
  opacity?: number;
  blendMode?: BlendMode;
  locked?: boolean;
  visible?: boolean;
}

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }

  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function createRasterLayer({
  id = createId('layer'),
  name,
  width,
  height,
  offset = { x: 0, y: 0 },
  opacity = 1,
  blendMode = 'normal',
  locked = false,
  visible = true,
}: RasterLayerOptions): Layer {
  return {
    id,
    name,
    type: 'raster',
    visible,
    locked,
    opacity,
    blendMode,
    offset,
    size: { w: width, h: height },
    hasMask: false,
    maskEnabled: true,
    effects: [],
    parentId: null,
    collapsed: false,
  };
}
