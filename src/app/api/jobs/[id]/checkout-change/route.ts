import {response,mutation,uuid,integer,text} from '../../../../../server/db/http';
import {userRpc} from '../../../../../server/db/rpc';
import {BackendError} from '../../../../../server/db/errors';
import type {CleanerJob} from '../../../../../contracts';
type Context={params:Promise<{id:string}>};
const halfHour=/^([01]\d|2[0-3]):(00|30)$/;
function clock(value:unknown){if(typeof value!=='string'||!halfHour.test(value))throw new BackendError('VALIDATION_ERROR');return value;}
/** Admins and owners set when the guest checks out and the next guest checks in; assigned cleaners are notified by the database. */
export async function POST(request:Request,c:Context){return response(async()=>{
 const {body,key}=await mutation(request,['checkoutTime','checkInTime','note','expectedVersion']);
 const checkout=clock(body.checkoutTime),checkIn=clock(body.checkInTime);if(checkIn<=checkout)throw new BackendError('VALIDATION_ERROR');
 const note=body.note==null||(typeof body.note==='string'&&!body.note.trim())?null:text(typeof body.note==='string'?body.note.trim():body.note,1000);
 return userRpc<CleanerJob>('bloom_job_checkout_change',{p_job:uuid((await c.params).id),p_checkout:checkout,p_check_in:checkIn,p_note:note,p_expected_version:integer(body.expectedVersion,1,2147483647),p_key:key});
});}
