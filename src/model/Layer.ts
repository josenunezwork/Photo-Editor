import type { AdjustmentNode } from './AdjustmentNode';
import type { BlendMode, LayerType, Point, Size } from './types';

export interface TextContent {
  content: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  align: 'left' | 'center' | 'right';
  bold: boolean;
  italic: boolean;
  letterSpacing: number;
  lineHeight: number;
  x: number;
  y: number;
}

export type LayerStyleType = 'drop-shadow' | 'inner-shadow' | 'outer-glow' | 'inner-glow' | 'bevel-emboss' | 'stroke' | 'color-overlay' | 'gradient-overlay';
export const LAYER_COLOR_LABELS = ['none', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'] as const;
export type LayerColorLabel = (typeof LAYER_COLOR_LABELS)[number];

export interface LayerStyle {
  id: string;
  type: LayerStyleType;
  enabled: boolean;
  params: Record<string, number | string | boolean>;
}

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
  styles: LayerStyle[];
  text?: TextContent;
  parentId: string | null;
  collapsed: boolean;
  colorLabel: LayerColorLabel;
}

export function createTextContent(width: number, height: number): TextContent {
  return {
    content: 'New text',
    fontFamily: 'Inter, system-ui, sans-serif',
    fontSize: Math.max(24, Math.round(height / 9)),
    color: '#ffffff',
    align: 'left',
    bold: true,
    italic: false,
    letterSpacing: 0,
    lineHeight: 1.25,
    x: Math.round(width * 0.08),
    y: Math.round(height * 0.38),
  };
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
  colorLabel?: LayerColorLabel;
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
  colorLabel?: LayerColorLabel;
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
  colorLabel?: LayerColorLabel;
}

export function createLayerStyle(type: LayerStyleType): LayerStyle {
  const defaults: Record<LayerStyleType, Record<string, number | string | boolean>> = {
    'drop-shadow': { color: '#000000', opacity: 0.55, distance: 8, angle: 135, size: 8 },
    'inner-shadow': { color: '#000000', opacity: 0.5, distance: 8, angle: 135, size: 6 },
    'outer-glow': { color: '#ffd24d', opacity: 0.6, size: 16 },
    'inner-glow': { color: '#ffe7a0', opacity: 0.6, size: 14 },
    'bevel-emboss': { highlightColor: '#ffffff', shadowColor: '#000000', angle: 135, size: 8, depth: 1, opacity: 0.75 },
    stroke: { color: '#ffffff', opacity: 1, width: 3, placement: 'outside' },
    'color-overlay': { color: '#3b82f6', opacity: 0.5 },
    'gradient-overlay': { color1: '#ff5e7a', color2: '#5b8cff', angle: 90, opacity: 0.85 },
  };

  return { id: createId('style'), type, enabled: true, params: { ...defaults[type] } };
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
  colorLabel = 'none',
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
    styles: [],
    parentId,
    collapsed: false,
    colorLabel,
  };
}

export function createGroupLayer({
  id = createId('group'),
  name,
  width,
  height,
  opacity = 1,
  blendMode = 'pass-through',
  locked = false,
  visible = true,
  parentId = null,
  collapsed = false,
  rotation = 0,
  hasMask = false,
  maskEnabled = true,
  maskLinked = true,
  colorLabel = 'none',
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
    styles: [],
    parentId,
    collapsed,
    colorLabel,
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
  colorLabel = 'none',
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
    styles: [],
    parentId,
    collapsed: false,
    colorLabel,
  };
}
