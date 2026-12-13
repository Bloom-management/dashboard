import {ApiError} from './api';

/** Share two network slots across room photos, note attachments and retries. */
export function createPhotoUploadScheduler(limit=2){
 let active=0;
 const waiting:Array<()=>void>=[];
 function drain(){while(active<limit&&waiting.length){active++;waiting.shift()!();}}
 return <T>(task:()=>Promise<T>):Promise<T>=>new Promise<T>((resolve,reject)=>{
  waiting.push(()=>{void Promise.resolve().then(task).then(resolve,reject).finally(()=>{active--;drain();});});
  drain();
 });
}
export const schedulePhotoUpload=createPhotoUploadScheduler();

export function interruptedPhoto(error:unknown){
 return error instanceof ApiError && (error.code==='NETWORK_ERROR'||error.code==='SOURCE_UNAVAILABLE');
}

/** Retry only the interrupted stage, releasing the shared slot during backoff. */
export async function photoStage<T>(signal:AbortSignal,task:()=>Promise<T>):Promise<T>{
 for(let attempt=0;;attempt++){
  try{
   return await schedulePhotoUpload(()=>{signal.throwIfAborted();return task();});
  }catch(error){
   if(signal.aborted||!interruptedPhoto(error)||attempt>=2)throw error;
   await new Promise<void>((resolve,reject)=>{
    const cancel=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},attempt===0?1000:3000);
    signal.addEventListener('abort',cancel,{once:true});
   });
  }
 }
}
