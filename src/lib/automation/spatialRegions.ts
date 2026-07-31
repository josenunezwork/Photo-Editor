/** Metadata-only, source-bound spatial selection contracts. No pixels or provider responses. */
import { isSourceFileWitness, sourceFileWitnessMatches, type SourceFileWitness } from './sourceFileWitness';

export type RegionRole = 'primary-subject' | 'background' | 'person' | 'face' | 'object' | 'text' | 'custom';
export type GridCellV1 = `${'A' | 'B' | 'C' | 'D' | 'E' | 'F'}${1 | 2 | 3 | 4 | 5 | 6}`;
export interface NormalizedRectV1 { x: number; y: number; width: number; height: number }
export interface RegionIntentV1 { kind: 'semantic-region'; version: 1; semanticRole: RegionRole; query: string; transferMode: 'per-target-required' | 'fixed-normalized'; onMissing: 'refuse'; onAmbiguous: 'refuse'; requiresHumanReview: true; observedHint?: { gridVersion: 1; anchorCells: readonly GridCellV1[]; normalizedRect: NormalizedRectV1 } }
/** Safe provider response envelope. The app creates and remembers requestId. */
export interface RegionProposalV1 { kind: 'region-proposal'; version: 1; requestId: string; projectId: string; documentRefId: string; targetFingerprint: string; intentFingerprint: string; observationDigest: string; transferMode: RegionIntentV1['transferMode']; semanticRole: RegionRole; query: string; anchorCells: readonly GridCellV1[]; normalizedRect: NormalizedRectV1 }
export interface HumanRegionApprovalV1 { kind: 'human-region-approval'; version: 1; requestId: string; projectId: string; documentRefId: string; targetFingerprint: string; proposalFingerprint: string; intentFingerprint: string; observationDigest: string; approvedAt: string }
export interface RegionRefV1 { kind: 'resolved-region'; version: 1; requestId: string; projectId: string; documentRefId: string; projectVersion: number; source: { kind: 'handle'; witness: SourceFileWitness } | { kind: 'snapshot' }; observationDigest: string; sourceSize: { width: number; height: number }; previewSize: { width: number; height: number }; frame: 'document-normalized-v1-top-left-right-down-decoded-upright'; sourceToPreview: readonly [number, number, number, number, number, number]; grid: { version: 1; columns: 6; rows: 6; anchorCells: readonly GridCellV1[] }; normalizedRect: NormalizedRectV1; resolution: { status: 'single-match'; resolver: 'human' | 'gemini-vision'; confidence: number | null; createdAt: string }; transferMode: RegionIntentV1['transferMode']; intentFingerprint: string; approvedProposal: RegionProposalV1; approval: HumanRegionApprovalV1 }
export interface SelectRegionOperationShapeV1 { operation: 'select-region'; version: 1; region: RegionRefV1; mode: 'replace'; antialias: true; feather: 0 }
export type SpatialRefusalReason = 'missing-region' | 'ambiguous-region' | 'source-mismatch' | 'human-review-required' | 'invalid-proposal';
export type SpatialResolutionReceiptV1 = { kind: 'spatial-resolution'; version: 1; status: 'resolved'; requestId: string; intentFingerprint: string; observationDigest: string; targetFingerprint: string; regionFingerprint: string; resolvedAt: string } | { kind: 'spatial-resolution'; version: 1; status: 'refused'; requestId: string; intentFingerprint: string; observationDigest: string; targetFingerprint: string; reason: SpatialRefusalReason; refusedAt: string };
export interface SpatialExecutionReceiptV1 { kind: 'spatial-execution'; version: 1; operationFingerprint: string; regionFingerprint: string; targetFingerprint: string; requestId: string; intentFingerprint: string; observationDigest: string; revisionBefore: number; revisionAfter: number; executionBounds: NormalizedRectV1; executedAt: string }

const MAX_DIMENSION = 100_000, MAX_PIXELS = 100_000_000;
const roles = new Set<RegionRole>(['primary-subject', 'background', 'person', 'face', 'object', 'text', 'custom']);
const cells = /^[A-F][1-6]$/, hash = /^[a-f0-9]{64}$/, id = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
type Plain = Record<string, unknown>;
const invalid = (message: string): never => { throw new Error(`Invalid spatial region: ${message}`); };

function strictObject(value: unknown, keys: readonly string[]): Plain { if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('expected plain object'); const proto=Object.getPrototypeOf(value); if(proto!==Object.prototype&&proto!==null) invalid('object prototype'); if(Object.getOwnPropertySymbols(value).length) invalid('symbol property'); for(const [key,d] of Object.entries(Object.getOwnPropertyDescriptors(value))){if(!keys.includes(key)) invalid(`unknown key ${key}`); if(!('value'in d)||d.get||d.set) invalid(`accessor key ${key}`);} return value as Plain; }
function strictArray(value: unknown, label: string): unknown[] { if(!Array.isArray(value)) invalid(label); const array=value as unknown[]; if(Object.getPrototypeOf(array)!==Array.prototype||Object.getOwnPropertySymbols(array).length||array.length>0xffffffff-1) invalid(label); const ds=Object.getOwnPropertyDescriptors(array), copy:unknown[]=[]; for(let i=0;i<array.length;i++){const d=ds[String(i)]; if(!d||!('value'in d)||d.get||d.set) invalid(label); copy.push(d.value);} const expected=new Set(['length',...Array.from({length:array.length},(_,i)=>String(i))]); for(const key of Object.keys(ds))if(!expected.has(key))invalid(label); return copy; }
const own=(o:Plain,k:string)=>Object.prototype.hasOwnProperty.call(o,k);
const text=(v:unknown,l:string)=>typeof v==='string'?v:invalid(l);
const finite=(v:unknown,l:string)=>typeof v==='number'&&Number.isFinite(v)?v:invalid(l);
const iso=(v:unknown,l:string)=>{const t=text(v,l); return !Number.isNaN(Date.parse(t))&&new Date(t).toISOString()===t?t:invalid(l);};
const hex=(v:unknown,l:string)=>{const t=text(v,l); return hash.test(t)?t:invalid(l);};
function rect(v:unknown):NormalizedRectV1 {const o=strictObject(v,['x','y','width','height']);const x=finite(o.x,'rect.x'),y=finite(o.y,'rect.y'),width=finite(o.width,'rect.width'),height=finite(o.height,'rect.height');if(x<0||y<0||width<=0||height<=0||x+width>1||y+height>1)invalid('rect bounds');return{x,y,width,height};}
function center(r:NormalizedRectV1):GridCellV1{return `${'ABCDEF'[Math.min(5,Math.floor((r.x+r.width/2)*6))]}${Math.min(6,Math.floor((r.y+r.height/2)*6)+1)}` as GridCellV1;}
function cellList(v:unknown,r:NormalizedRectV1):GridCellV1[]{const a=strictArray(v,'anchorCells');if(!a.length||a.length>36)invalid('anchorCells');const sorted=[...new Set(a.map(x=>text(x,'cell') as GridCellV1))].sort();if(sorted.some(x=>!cells.test(x))||!sorted.includes(center(r)))invalid('anchorCells');return sorted;}
function size(v:unknown,l:string){const o=strictObject(v,['width','height']);const width=finite(o.width,`${l}.width`),height=finite(o.height,`${l}.height`);if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>MAX_DIMENSION||height>MAX_DIMENSION||width*height>MAX_PIXELS)invalid(`${l} limits`);return{width,height};}
function witness(v:unknown):SourceFileWitness{strictObject(v,['kind','byteLength','lastModified']);return isSourceFileWitness(v)?{...v}:invalid('source witness');}
function semantic(o:Plain){const semanticRole=text(o.semanticRole,'semanticRole')as RegionRole,query=text(o.query,'query');if(!roles.has(semanticRole)||query.length<1||query.length>512||query.trim()!==query)invalid('semantic');return{semanticRole,query};}
function freeze<T>(v:T):T{if(v&&typeof v==='object'&&!Object.isFrozen(v)){Object.freeze(v);for(const x of Object.values(v as Record<string,unknown>))freeze(x);}return v;}

export function parseRegionIntentV1(v:unknown):RegionIntentV1{const o=strictObject(v,['kind','version','semanticRole','query','transferMode','onMissing','onAmbiguous','requiresHumanReview','observedHint']);if(o.kind!=='semantic-region'||o.version!==1||(o.transferMode!=='per-target-required'&&o.transferMode!=='fixed-normalized')||o.onMissing!=='refuse'||o.onAmbiguous!=='refuse'||o.requiresHumanReview!==true)invalid('intent');const transferMode=o.transferMode as RegionIntentV1['transferMode'];let observedHint:RegionIntentV1['observedHint'];if(own(o,'observedHint')){const h=strictObject(o.observedHint,['gridVersion','anchorCells','normalizedRect']);if(h.gridVersion!==1)invalid('hint');const normalizedRect=rect(h.normalizedRect);observedHint={gridVersion:1,normalizedRect,anchorCells:cellList(h.anchorCells,normalizedRect)};}return freeze({kind:'semantic-region',version:1,...semantic(o),transferMode,onMissing:'refuse',onAmbiguous:'refuse',requiresHumanReview:true,...(observedHint?{observedHint}:{})});}
export function parseRegionProposalV1(v:unknown):RegionProposalV1{const o=strictObject(v,['kind','version','requestId','projectId','documentRefId','targetFingerprint','intentFingerprint','observationDigest','transferMode','semanticRole','query','anchorCells','normalizedRect']);if(o.kind!=='region-proposal'||o.version!==1||(o.transferMode!=='per-target-required'&&o.transferMode!=='fixed-normalized'))invalid('proposal');const normalizedRect=rect(o.normalizedRect),requestId=text(o.requestId,'requestId'),projectId=text(o.projectId,'projectId'),documentRefId=text(o.documentRefId,'documentRefId'),transferMode=o.transferMode as RegionIntentV1['transferMode'];if(!id.test(requestId)||!id.test(projectId)||!id.test(documentRefId))invalid('proposal target');return freeze({kind:'region-proposal',version:1,requestId,projectId,documentRefId,targetFingerprint:hex(o.targetFingerprint,'targetFingerprint'),intentFingerprint:hex(o.intentFingerprint,'intentFingerprint'),observationDigest:hex(o.observationDigest,'observationDigest'),transferMode,...semantic(o),normalizedRect,anchorCells:cellList(o.anchorCells,normalizedRect)});}
export function parseHumanRegionApprovalV1(v:unknown):HumanRegionApprovalV1{const o=strictObject(v,['kind','version','requestId','projectId','documentRefId','targetFingerprint','proposalFingerprint','intentFingerprint','observationDigest','approvedAt']);if(o.kind!=='human-region-approval'||o.version!==1)invalid('approval');const requestId=text(o.requestId,'requestId'),projectId=text(o.projectId,'projectId'),documentRefId=text(o.documentRefId,'documentRefId');if(!id.test(requestId)||!id.test(projectId)||!id.test(documentRefId))invalid('approval target');return freeze({kind:'human-region-approval',version:1,requestId,projectId,documentRefId,targetFingerprint:hex(o.targetFingerprint,'targetFingerprint'),proposalFingerprint:hex(o.proposalFingerprint,'proposalFingerprint'),intentFingerprint:hex(o.intentFingerprint,'intentFingerprint'),observationDigest:hex(o.observationDigest,'observationDigest'),approvedAt:iso(o.approvedAt,'approvedAt')});}
export function parseRegionRefV1(v:unknown):RegionRefV1{const o=strictObject(v,['kind','version','requestId','projectId','documentRefId','projectVersion','source','observationDigest','sourceSize','previewSize','frame','sourceToPreview','grid','normalizedRect','resolution','transferMode','intentFingerprint','approvedProposal','approval']);if(o.kind!=='resolved-region'||o.version!==1)invalid('region ref');const requestId=text(o.requestId,'requestId'),projectId=text(o.projectId,'projectId'),documentRefId=text(o.documentRefId,'documentRefId');if(!id.test(requestId)||!id.test(projectId)||!id.test(documentRefId)||!Number.isSafeInteger(o.projectVersion)||(o.projectVersion as number)<0)invalid('identity');const s=strictObject(o.source,['kind','witness']);const source:RegionRefV1['source']=s.kind==='handle'?(own(s,'witness')?{kind:'handle',witness:witness(s.witness)}:invalid('handle witness')):s.kind==='snapshot'?!own(s,'witness')?{kind:'snapshot'}:invalid('snapshot witness'):invalid('source kind');const observationDigest=hex(o.observationDigest,'observationDigest'),intentFingerprint=hex(o.intentFingerprint,'intentFingerprint'),sourceSize=size(o.sourceSize,'sourceSize'),previewSize=size(o.previewSize,'previewSize');if(o.frame!=='document-normalized-v1-top-left-right-down-decoded-upright')invalid('frame');const t=strictArray(o.sourceToPreview,'sourceToPreview');if(t.length!==6)invalid('frame');const a=t.map((x,i)=>finite(x,`affine.${i}`)),sx=previewSize.width/sourceSize.width,sy=previewSize.height/sourceSize.height;if(a[0]!==sx||a[1]!==0||a[2]!==0||a[3]!==sy||a[4]!==0||a[5]!==0)invalid('affine');const normalizedRect=rect(o.normalizedRect),g=strictObject(o.grid,['version','columns','rows','anchorCells']);if(g.version!==1||g.columns!==6||g.rows!==6)invalid('grid');const r=strictObject(o.resolution,['status','resolver','confidence','createdAt']);if(r.status!=='single-match'||(r.resolver!=='human'&&r.resolver!=='gemini-vision')||(r.confidence!==null&&(typeof r.confidence!=='number'||!Number.isFinite(r.confidence)||r.confidence<0||r.confidence>1))||(o.transferMode!=='per-target-required'&&o.transferMode!=='fixed-normalized'))invalid('resolution');const transferMode=o.transferMode as RegionIntentV1['transferMode'];const approvedProposal=parseRegionProposalV1(o.approvedProposal),approval=parseHumanRegionApprovalV1(o.approval);if(approvedProposal.requestId!==requestId||approvedProposal.projectId!==projectId||approvedProposal.documentRefId!==documentRefId||approvedProposal.intentFingerprint!==intentFingerprint||approvedProposal.observationDigest!==observationDigest||approvedProposal.transferMode!==transferMode||approvedProposal.semanticRole!==undefined&& (approvedProposal.normalizedRect.x!==normalizedRect.x||approvedProposal.normalizedRect.y!==normalizedRect.y||approvedProposal.normalizedRect.width!==normalizedRect.width||approvedProposal.normalizedRect.height!==normalizedRect.height||approvedProposal.anchorCells.join(',')!==cellList(g.anchorCells,normalizedRect).join(','))||approval.requestId!==requestId||approval.projectId!==projectId||approval.documentRefId!==documentRefId||approval.targetFingerprint!==approvedProposal.targetFingerprint||approval.intentFingerprint!==intentFingerprint||approval.observationDigest!==observationDigest)invalid('approval binding');return freeze({kind:'resolved-region',version:1,requestId,projectId,documentRefId,projectVersion:o.projectVersion as number,source,observationDigest,sourceSize,previewSize,frame:'document-normalized-v1-top-left-right-down-decoded-upright',sourceToPreview:a as unknown as RegionRefV1['sourceToPreview'],grid:{version:1,columns:6,rows:6,anchorCells:cellList(g.anchorCells,normalizedRect)},normalizedRect,resolution:{status:'single-match',resolver:r.resolver as 'human'|'gemini-vision',confidence:r.confidence as number|null,createdAt:iso(r.createdAt,'createdAt')},transferMode,intentFingerprint,approvedProposal,approval});}
export function parseSelectRegionOperationShapeV1(v:unknown):SelectRegionOperationShapeV1{const o=strictObject(v,['operation','version','region','mode','antialias','feather']);if(o.operation!=='select-region'||o.version!==1||o.mode!=='replace'||o.antialias!==true||o.feather!==0)invalid('selection operation');return freeze({operation:'select-region',version:1,region:parseRegionRefV1(o.region),mode:'replace',antialias:true,feather:0});}

export function stableJson(v:unknown):string{if(v===null||typeof v==='string'||typeof v==='boolean')return JSON.stringify(v);if(typeof v==='number')return Number.isFinite(v)?JSON.stringify(v):invalid('nonfinite canonical value');if(Array.isArray(v)){const a=strictArray(v,'canonical array');return`[${a.map(stableJson).join(',')}]`;}if(v&&typeof v==='object'){const o=strictObject(v,Object.keys(v));return`{${Object.keys(o).sort().map(k=>`${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;}return invalid('canonical value');}
export async function sha256Fingerprint(v:unknown):Promise<string>{if(!globalThis.crypto?.subtle)throw new Error('WebCrypto SHA-256 is unavailable');const d=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(stableJson(v)));return[...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,'0')).join('');}
export const fingerprintRegionIntentV1=(v:RegionIntentV1)=>sha256Fingerprint(parseRegionIntentV1(v));
export const fingerprintRegionProposalV1=(v:RegionProposalV1)=>sha256Fingerprint(parseRegionProposalV1(v));
export const fingerprintRegionRefV1=(v:RegionRefV1)=>sha256Fingerprint(parseRegionRefV1(v));

declare const verifiedRegionBrand: unique symbol;
export type VerifiedRegionRefV1 = RegionRefV1 & { readonly [verifiedRegionBrand]: true };
export async function verifyRegionRefV1(value: unknown): Promise<VerifiedRegionRefV1> {
  const ref = parseRegionRefV1(value);
  const proposalFingerprint = await fingerprintRegionProposalV1(ref.approvedProposal);
  const target = await targetFingerprintFor(ref.projectId, ref.documentRefId);

  if (
    ref.approval.proposalFingerprint !== proposalFingerprint
    || ref.approvedProposal.targetFingerprint !== target
    || ref.approval.targetFingerprint !== target
  ) {
    invalid('verified approval');
  }

  return ref as VerifiedRegionRefV1;
}
declare const verifiedOperationBrand: unique symbol;
export type VerifiedSelectRegionOperationV1 = SelectRegionOperationShapeV1 & { readonly [verifiedOperationBrand]: true; readonly region: VerifiedRegionRefV1 };
export async function verifySelectRegionOperationV1(value: unknown): Promise<VerifiedSelectRegionOperationV1> {
  const shape = parseSelectRegionOperationShapeV1(value);
  const region = await verifyRegionRefV1(shape.region);
  return freeze({ ...shape, region }) as VerifiedSelectRegionOperationV1;
}
export interface TrustedRegionMetadata { requestId:string; projectId:string; documentRefId:string; projectVersion:number; source:RegionRefV1['source']; observationDigest:string; sourceSize:{width:number;height:number}; previewSize:{width:number;height:number}; resolution:RegionRefV1['resolution']; }
function snapshotTrusted(v:TrustedRegionMetadata):TrustedRegionMetadata{const o=strictObject(v,['requestId','projectId','documentRefId','projectVersion','source','observationDigest','sourceSize','previewSize','resolution']);const requestId=text(o.requestId,'requestId'),projectId=text(o.projectId,'projectId'),documentRefId=text(o.documentRefId,'documentRefId');if(!id.test(requestId)||!id.test(projectId)||!id.test(documentRefId)||!Number.isSafeInteger(o.projectVersion)||(o.projectVersion as number)<0)invalid('trusted identity');const sourceObj=strictObject(o.source,['kind','witness']);const source:RegionRefV1['source']=sourceObj.kind==='handle'&&own(sourceObj,'witness')?{kind:'handle',witness:witness(sourceObj.witness)}:sourceObj.kind==='snapshot'&&!own(sourceObj,'witness')?{kind:'snapshot'}:invalid('trusted source');const resolution=strictObject(o.resolution,['status','resolver','confidence','createdAt']);return freeze({requestId,projectId,documentRefId,projectVersion:o.projectVersion as number,source,observationDigest:hex(o.observationDigest,'observationDigest'),sourceSize:size(o.sourceSize,'sourceSize'),previewSize:size(o.previewSize,'previewSize'),resolution:{status:resolution.status as 'single-match',resolver:resolution.resolver as 'human'|'gemini-vision',confidence:resolution.confidence as number|null,createdAt:iso(resolution.createdAt,'createdAt')}});}
export async function buildRegionRefV1(
  trusted: TrustedRegionMetadata,
  intent: RegionIntentV1,
  proposal: RegionProposalV1,
  approval: HumanRegionApprovalV1,
): Promise<VerifiedRegionRefV1> {
  const t = snapshotTrusted(trusted);
  const i = parseRegionIntentV1(intent);
  const p = parseRegionProposalV1(proposal);
  const a = parseHumanRegionApprovalV1(approval);
  const intentFingerprint = await fingerprintRegionIntentV1(i);
  const proposalFingerprint = await fingerprintRegionProposalV1(p);
  const targetFingerprint = await targetFingerprintFor(t.projectId, t.documentRefId);

  if (
    p.requestId !== t.requestId || p.projectId !== t.projectId || p.documentRefId !== t.documentRefId
    || p.targetFingerprint !== targetFingerprint || p.intentFingerprint !== intentFingerprint
    || p.observationDigest !== t.observationDigest || p.transferMode !== i.transferMode
    || p.semanticRole !== i.semanticRole || p.query !== i.query || a.requestId !== t.requestId
    || a.projectId !== t.projectId || a.documentRefId !== t.documentRefId
    || a.targetFingerprint !== targetFingerprint || a.intentFingerprint !== intentFingerprint
    || a.observationDigest !== t.observationDigest || a.proposalFingerprint !== proposalFingerprint
  ) {
    invalid('request correlation');
  }

  return verifyRegionRefV1({
    kind: 'resolved-region', version: 1, ...t, intentFingerprint, transferMode: i.transferMode,
    approvedProposal: p, approval: a,
    frame: 'document-normalized-v1-top-left-right-down-decoded-upright',
    sourceToPreview: [t.previewSize.width / t.sourceSize.width, 0, 0, t.previewSize.height / t.sourceSize.height, 0, 0],
    grid: { version: 1, columns: 6, rows: 6, anchorCells: [...p.anchorCells] },
    normalizedRect: { ...p.normalizedRect },
  });
}
export type CurrentRegionSource=Pick<TrustedRegionMetadata,'projectId'|'documentRefId'|'projectVersion'|'source'|'sourceSize'|'previewSize'|'observationDigest'>;
export function regionRefMatchesSource(ref:RegionRefV1,current:CurrentRegionSource):boolean{try{const r=parseRegionRefV1(ref);return r.projectId===current.projectId&&r.documentRefId===current.documentRefId&&r.projectVersion===current.projectVersion&&r.observationDigest===current.observationDigest&&r.source.kind===current.source.kind&&r.sourceSize.width===current.sourceSize.width&&r.sourceSize.height===current.sourceSize.height&&r.previewSize.width===current.previewSize.width&&r.previewSize.height===current.previewSize.height&&(r.source.kind==='snapshot'||current.source.kind==='handle'&&sourceFileWitnessMatches({size:current.source.witness.byteLength,lastModified:current.source.witness.lastModified},r.source.witness));}catch{return false;}}
export function assertRegionRefSourceCurrent(ref:RegionRefV1,current:CurrentRegionSource):void{if(!regionRefMatchesSource(ref,current))invalid('source no longer current');}
/** Shape decoder only; use verifySpatialResolutionReceiptV1 before relying on it. */
export function parseSpatialResolutionReceiptV1(v:unknown):SpatialResolutionReceiptV1{const o=strictObject(v,['kind','version','status','requestId','intentFingerprint','observationDigest','targetFingerprint','regionFingerprint','resolvedAt','reason','refusedAt']);if(o.kind!=='spatial-resolution'||o.version!==1)invalid('receipt');const requestId=text(o.requestId,'requestId');if(!id.test(requestId))invalid('requestId');const base={kind:'spatial-resolution' as const,version:1 as const,requestId,intentFingerprint:hex(o.intentFingerprint,'intentFingerprint'),observationDigest:hex(o.observationDigest,'observationDigest'),targetFingerprint:hex(o.targetFingerprint,'targetFingerprint')};if(o.status==='resolved'){if(own(o,'reason')||own(o,'refusedAt'))invalid('resolved receipt');return freeze({...base,status:'resolved' as const,regionFingerprint:hex(o.regionFingerprint,'regionFingerprint'),resolvedAt:iso(o.resolvedAt,'resolvedAt')});}const reasons=new Set<SpatialRefusalReason>(['missing-region','ambiguous-region','source-mismatch','human-review-required','invalid-proposal']);if(o.status!=='refused'||own(o,'regionFingerprint')||own(o,'resolvedAt')||!reasons.has(text(o.reason,'reason')as SpatialRefusalReason))invalid('refused receipt');return freeze({...base,status:'refused' as const,reason:o.reason as SpatialRefusalReason,refusedAt:iso(o.refusedAt,'refusedAt')});}

export interface SpatialResolutionExpectedRequestV1 {
  requestId: string;
  projectId: string;
  documentRefId: string;
  intentFingerprint: string;
  observationDigest: string;
}

export function parseSpatialResolutionExpectedRequestV1(value: unknown): SpatialResolutionExpectedRequestV1 {
  const expected = strictObject(value, ['requestId', 'projectId', 'documentRefId', 'intentFingerprint', 'observationDigest']);
  const requestId = text(expected.requestId, 'requestId');
  const projectId = text(expected.projectId, 'projectId');
  const documentRefId = text(expected.documentRefId, 'documentRefId');
  if (!id.test(requestId) || !id.test(projectId) || !id.test(documentRefId)) invalid('expected request identity');
  return freeze({
    requestId,
    projectId,
    documentRefId,
    intentFingerprint: hex(expected.intentFingerprint, 'intentFingerprint'),
    observationDigest: hex(expected.observationDigest, 'observationDigest'),
  });
}

export type SpatialResolutionReceiptContextV1 =
  | { status: 'resolved'; ref: unknown }
  | { status: 'refused'; expected: unknown };

type ResolvedSpatialResolutionReceiptV1 = Extract<SpatialResolutionReceiptV1, { status: 'resolved' }>;

function requireResolvedReceipt(value: SpatialResolutionReceiptV1): ResolvedSpatialResolutionReceiptV1 {
  if (value.status !== 'resolved') invalid('receipt status context');
  return value as ResolvedSpatialResolutionReceiptV1;
}

function targetFingerprintFor(projectId: string, documentRefId: string): Promise<string> {
  return sha256Fingerprint({ projectId, documentRefId });
}

export async function verifySpatialResolutionReceiptV1(
  value: unknown,
  context: SpatialResolutionReceiptContextV1,
): Promise<SpatialResolutionReceiptV1> {
  const receipt = parseSpatialResolutionReceiptV1(value);
  if (receipt.status !== context.status) invalid('receipt status context');

  if (context.status === 'resolved') {
    const resolvedReceipt = requireResolvedReceipt(receipt);
    const ref = await verifyRegionRefV1(context.ref);
    const target = await targetFingerprintFor(ref.projectId, ref.documentRefId);
    if (
      receipt.requestId !== ref.requestId || receipt.intentFingerprint !== ref.intentFingerprint
      || receipt.observationDigest !== ref.observationDigest || receipt.targetFingerprint !== target
      || resolvedReceipt.regionFingerprint !== await fingerprintRegionRefV1(ref)
    ) invalid('receipt correlation');
    return receipt;
  }

  const expected = parseSpatialResolutionExpectedRequestV1(context.expected);
  const target = await targetFingerprintFor(expected.projectId, expected.documentRefId);
  if (
    receipt.requestId !== expected.requestId || receipt.intentFingerprint !== expected.intentFingerprint
    || receipt.observationDigest !== expected.observationDigest || receipt.targetFingerprint !== target
  ) invalid('receipt correlation');
  return receipt;
}

declare const verifiedExecutionReceiptBrand: unique symbol;
export type VerifiedSpatialExecutionReceiptV1 = SpatialExecutionReceiptV1 & {
  readonly [verifiedExecutionReceiptBrand]: true;
};

function parseSpatialExecutionReceiptShapeV1(value: unknown): SpatialExecutionReceiptV1 {
  const receipt = strictObject(value, [
    'kind', 'version', 'operationFingerprint', 'regionFingerprint', 'targetFingerprint', 'requestId',
    'intentFingerprint', 'observationDigest', 'revisionBefore', 'revisionAfter', 'executionBounds', 'executedAt',
  ]);
  if (receipt.kind !== 'spatial-execution' || receipt.version !== 1) invalid('execution receipt');

  const requestId = text(receipt.requestId, 'requestId');
  if (!id.test(requestId)) invalid('requestId');
  return freeze({
    kind: 'spatial-execution',
    version: 1,
    operationFingerprint: hex(receipt.operationFingerprint, 'operationFingerprint'),
    regionFingerprint: hex(receipt.regionFingerprint, 'regionFingerprint'),
    targetFingerprint: hex(receipt.targetFingerprint, 'targetFingerprint'),
    requestId,
    intentFingerprint: hex(receipt.intentFingerprint, 'intentFingerprint'),
    observationDigest: hex(receipt.observationDigest, 'observationDigest'),
    revisionBefore: finite(receipt.revisionBefore, 'revisionBefore'),
    revisionAfter: finite(receipt.revisionAfter, 'revisionAfter'),
    executionBounds: rect(receipt.executionBounds),
    executedAt: iso(receipt.executedAt, 'executedAt'),
  });
}

/** Verifies the complete execution authority chain; there is no shape-only execution decoder. */
export async function verifySpatialExecutionReceiptV1(
  value: unknown,
  ref: unknown,
  operation: unknown,
): Promise<VerifiedSpatialExecutionReceiptV1> {
  // Snapshot every caller-controlled object before any crypto await can yield control.
  const receipt = parseSpatialExecutionReceiptShapeV1(value);
  const refSnapshot = parseRegionRefV1(ref);
  const operationSnapshot = parseSelectRegionOperationShapeV1(operation);

  const validRef = await verifyRegionRefV1(refSnapshot);
  const validOperation = await verifySelectRegionOperationV1(operationSnapshot);
  const { executionBounds, revisionBefore, revisionAfter } = receipt;
  if (
    executionBounds.x !== validRef.normalizedRect.x || executionBounds.y !== validRef.normalizedRect.y
    || executionBounds.width !== validRef.normalizedRect.width || executionBounds.height !== validRef.normalizedRect.height
    || !Number.isSafeInteger(revisionBefore) || !Number.isSafeInteger(revisionAfter)
    || revisionBefore < 0 || revisionAfter <= revisionBefore
  ) invalid('execution proof');

  const { operationFingerprint, regionFingerprint, targetFingerprint: receiptTarget, requestId, intentFingerprint, observationDigest } = receipt;
  const refFingerprint = await fingerprintRegionRefV1(validRef);
  const target = await targetFingerprintFor(validRef.projectId, validRef.documentRefId);

  if (
    await fingerprintRegionRefV1(validOperation.region) !== refFingerprint
    || operationFingerprint !== await sha256Fingerprint(validOperation)
    || regionFingerprint !== refFingerprint || receiptTarget !== target
    || requestId !== validRef.requestId || intentFingerprint !== validRef.intentFingerprint
    || observationDigest !== validRef.observationDigest
  ) invalid('execution correlation');

  return freeze({
    kind: 'spatial-execution', version: 1, operationFingerprint, regionFingerprint,
    targetFingerprint: receiptTarget, requestId, intentFingerprint, observationDigest,
    revisionBefore, revisionAfter, executionBounds, executedAt: receipt.executedAt,
  }) as VerifiedSpatialExecutionReceiptV1;
}
