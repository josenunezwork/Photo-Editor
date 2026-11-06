export type ChannelId = 'square' | 'story' | 'banner';
export interface Brand { name: string; accent: string; priceLabel: string }
export interface Promotion { row: number; id: string; sku: string; product: string; price: string; photoSha256: string; cardSha256: string }
export interface EditionContext { brand: Brand; font: Buffer }
export interface Rect { x: number; y: number; width: number; height: number }
export interface RenderedChannel { bytes: Buffer; width: number; height: number; photoBox: Rect; textBoxes: Record<string, Rect> }
export interface ReleaseFile { path: string; sha256: string; bytes: number; kind: 'channel' | 'line-sheet'; channel?: ChannelId; rowId?: string }
export interface EditionRelease {
  version: 1; approval: string; brand: Brand; catalogApproval: string; files: ReleaseFile[];
  rows: { row: number; id: string; sku: string; product: string; price: string; status: 'included' | 'partial' | 'held'; reasons: string[];
    cells: { target: ChannelId | 'line-sheet'; status: 'ready' | 'held'; reason?: string }[] }[];
}
