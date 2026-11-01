import {describe,expect,it} from 'vitest';
import {bindPreparedReferenceAssets} from './preparedReferenceAssets';
const source={id:'source',name:'Source',role:'source' as const,width:1,height:1,rgbaBase64:'AQID/w=='};
const reference={id:'reference',name:'Selected reference',role:'reference' as const,width:1,height:1,rgbaBase64:'UFpkgA=='};
const mask={id:'mask',name:'Protection',role:'mask' as const,width:1,height:1,rgbaBase64:'AAAA/w=='};
const invocation={parameters:[],referenceBindings:[{name:'logo',assetId:reference.id}]};
const info=(asset:typeof source|typeof reference|typeof mask)=>({id:asset.id,name:asset.name,role:asset.role,width:asset.width,height:asset.height});
describe('V4 task-admitted reference asset binding',()=>{
 it('returns exactly the admitted full asset order while retaining straight-alpha reference bytes',()=>{const declared=[info(source),info(reference),info(mask)],assets=bindPreparedReferenceAssets(declared,source,mask,reference,invocation)!;expect(assets.map(asset=>asset.id)).toEqual(['source','reference','mask']);expect(assets[1]?.rgbaBase64).toBe(reference.rgbaBase64);expect(Object.isFrozen(assets)).toBe(true);});
 it('refuses reference identity changes and additional admitted references',()=>{const declared=[info(source),info(reference)];for(const changed of [{...reference,id:'foreign'},{...reference,name:'Another reference'},{...reference,width:2},{...reference,role:'source' as const}])expect(bindPreparedReferenceAssets(declared,source,null,changed,invocation)).toBeNull();expect(bindPreparedReferenceAssets([...declared,{...info(reference),id:'second'}],source,null,reference,invocation)).toBeNull();});
 it('refuses absent protection pixels, duplicate IDs, wrong invocation bindings and invalid encoded pixels',()=>{expect(bindPreparedReferenceAssets([info(source),info(reference),info(mask)],source,null,reference,invocation)).toBeNull();expect(bindPreparedReferenceAssets([info(source),info(reference)],source,null,{...reference,id:source.id},invocation)).toBeNull();expect(bindPreparedReferenceAssets([info(source),info(reference)],source,null,reference,{...invocation,referenceBindings:[{name:'logo',assetId:'foreign'}]})).toBeNull();expect(bindPreparedReferenceAssets([info(source),info(reference)],source,null,{...reference,rgbaBase64:'invalid'},invocation)).toBeNull();});
});
