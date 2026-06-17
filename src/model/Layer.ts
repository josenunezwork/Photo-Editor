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
  rotation: number;
  size: Size;
  hasMask: boolean;
  maskEnabled: boolean;
  maskLinked: boolean;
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
  rotation?: number;
  opacity?: number;
  blendMode?: BlendMode;
  locked?: boolean;
  visible?: boolean;
  parentId?: string | null;
  hasMask?: boolean;
  maskEnabled?: boolean;
  maskLinked?: boolean;
}

export interface GroupLayerOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  opacity?: number;
  blendMode?: BlendMode;
  locked?: boolean;
  visible?: boolean;
  parentId?: string | null;
  collapsed?: boolean;
  rotation?: number;
  hasMask?: boolean;
  maskEnabled?: boolean;
  maskLinked?: boolean;
}

export interface AdjustmentLayerOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  effects: AdjustmentNode[];
  opacity?: number;
  locked?: boolean;
  visible?: boolean;
  parentId?: string | null;
  rotation?: number;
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
  rotation = 0,
  opacity = 1,
  blendMode = 'normal',
  locked = false,
  visible = true,
  parentId = null,
  hasMask = false,
  maskEnabled = true,
  maskLinked = true,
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
    rotation,
    size: { w: width, h: height },
    hasMask,
    maskEnabled,
    maskLinked,
    effects: [],
    parentId,
    collapsed: false,
  };
}

export function createGroupLayer({
  id = createId('group'),
  name,
  width,
  height,
  opacity = 1,
  blendMode = 'normal',
  locked = false,
  visible = true,
  parentId = null,
  collapsed = false,
  rotation = 0,
  hasMask = false,
  maskEnabled = true,
  maskLinked = true,
}: GroupLayerOptions): Layer {
  return {
    id,
    name,
    type: 'group',
    visible,
    locked,
    opacity,
    blendMode,
    offset: { x: 0, y: 0 },
    rotation,
    size: { w: width, h: height },
    hasMask,
    maskEnabled,
    maskLinked,
    effects: [],
    parentId,
    collapsed,
  };
}

export function createAdjustmentLayer({
  id = createId('adjustment'),
  name,
  width,
  height,
  effects,
  opacity = 1,
  locked = false,
  visible = true,
  parentId = null,
  rotation = 0,
}: AdjustmentLayerOptions): Layer {
  return {
    id,
    name,
    type: 'adjustment',
    visible,
    locked,
    opacity,
    blendMode: 'normal',
    offset: { x: 0, y: 0 },
    rotation,
    size: { w: width, h: height },
    hasMask: false,
    maskEnabled: true,
    maskLinked: true,
    effects,
    parentId,
    collapsed: false,
  };
}
