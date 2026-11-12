import { describe,expect,it,vi } from 'vitest';
import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { ordinaryGeneralImageMethodPreparation,ordinaryGeneralImageSelectedSupportSetCapability,ordinaryGeneralImageSupportSetCapability } from './generalImagePreparedReference';

async function fixture(){
  const f=await createGeneralImageSupportSetFixture();
  const source={id:'source',name:'Source',role:'source' as const,...encodeGeneralImagePixels(1,1,Uint8Array.from([20,40,60,255]))!};
  const status:GeneralImageWorkerStatus={version:'general-image-v14',workerId:'worker',runtime:'ready',provider:'openai',model:'test',providerReady:true,modelRouting:GENERAL_IMAGE_TEST_POLICY,imageService:null,methodSupportSet:f.capability};
  return {...f,source,status,invocation:{parameters:[],referenceBindings:[]}};
}
describe('ordinary V5 support-set intake',()=>{
  it('selects only the explicit ready support-set capability and keeps the original source-only invocation',async()=>{
    const f=await fixture();
    const result=(await ordinaryGeneralImageMethodPreparation(f.version,f.invocation,[f.source],'task',0,f.status))!;
    expect(result.capability).toEqual(f.capability);expect(result.request.source).toEqual(f.source);expect(result.request.invocation).toEqual(f.invocation);expect(result.reference).toBeUndefined();expect(result.request.referencePreparation).toBeUndefined();
    expect(ordinaryGeneralImageSupportSetCapability(f.status,[f.source])).toEqual(f.capability);
    expect(await ordinaryGeneralImageMethodPreparation(f.version,f.invocation,[f.source],'task',0,{...f.status,methodSupportSet:undefined})).toBeNull();
    expect(await ordinaryGeneralImageMethodPreparation(f.version,f.invocation,[f.source],'task',0,{...f.status,methodSupportSet:{...f.capability,ready:false}})).toBeNull();
    const reference={...f.source,id:'reference',role:'reference' as const};
    expect(ordinaryGeneralImageSupportSetCapability(f.status,[f.source,reference])).toBeUndefined();
    expect(await ordinaryGeneralImageMethodPreparation(f.version,f.invocation,[f.source,reference],'task',0,f.status)).toBeNull();
  });
  it('obtains the selected V5 peer capability without treating missing or unavailable status as ready',async()=>{
    const f=await fixture(),controller=new AbortController();
    const worker={status:vi.fn(async()=>f.status)};
    expect(await ordinaryGeneralImageSelectedSupportSetCapability(worker,[f.version],controller.signal)).toEqual(f.capability);
    expect(worker.status).toHaveBeenCalledOnce();
    worker.status.mockResolvedValue({...f.status,runtime:'unavailable'});
    expect(await ordinaryGeneralImageSelectedSupportSetCapability(worker,[f.version],controller.signal)).toBeUndefined();
    controller.abort();worker.status.mockResolvedValue(f.status);
    expect(await ordinaryGeneralImageSelectedSupportSetCapability(worker,[f.version],controller.signal)).toBeUndefined();
  });
});
