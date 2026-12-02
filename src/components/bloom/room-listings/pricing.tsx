'use client';
import {useCallback,useState,useRef} from 'react';
import {request} from '../api';
import {ErrorNotice,Loading,useResource} from '../primitives';
import {money} from '../dates';
import styles from './drafts.module.css';
type Rules={firstHostCents:number;additionalHostCents:number;firstPoolCents:number;additionalPoolCents:number;revision:number};
const labels={firstHostCents:'Host · First room',additionalHostCents:'Host · Additional room',firstPoolCents:'Cleaner pool · First room',additionalPoolCents:'Cleaner pool · Additional room'};
function Editor({rules,propertyId,onSaved}:{rules:Rules;propertyId:string;onSaved:()=>void}){const [values,setValues]=useState(Object.fromEntries(Object.keys(labels).map(k=>[k,String(rules[k as keyof Rules]/100)])));const [busy,setBusy]=useState(false);const [error,setError]=useState<unknown>();const receipt=useRef<{input:string;key:string}|null>(null);return <form className={styles.editor} onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);setError(undefined);const body={rules:Object.fromEntries(Object.entries(values).map(([k,v])=>[k,Math.round(Number(v)*100)])),revision:rules.revision};const input=JSON.stringify(body);if(receipt.current?.input!==input)receipt.current={input,key:crypto.randomUUID()};try{await request(`/properties/${propertyId}/visit-pricing`,{body,key:receipt.current.key});onSaved();}catch(e){setError(e);}finally{setBusy(false);}}}><div className={styles.cards}>{Object.entries(labels).map(([k,label])=><label key={k}>{label}<input required inputMode="decimal" value={values[k]} onChange={e=>setValues({...values,[k]:e.target.value})}/></label>)}</div><table><thead><tr><th>Rooms</th><th>Host</th><th>Solo</th><th>Each of two</th></tr></thead><tbody>{[1,2,3,4].map(n=><tr key={n}><td>{n}</td><td>{money(rules.firstHostCents+(n-1)*rules.additionalHostCents)}</td><td>{money(rules.firstPoolCents+(n-1)*rules.additionalPoolCents)}</td><td>{money((rules.firstPoolCents+(n-1)*rules.additionalPoolCents)/2)}</td></tr>)}</tbody></table><button className="bloom-button" disabled={busy}>Save pricing</button>{error!=null&&<ErrorNotice error={error}/>}</form>;}
export function HousePricing({propertyId}:{propertyId:string}){const load=useCallback((signal:AbortSignal)=>request<Rules>(`/properties/${propertyId}/visit-pricing`,{signal}),[propertyId]);const data=useResource(load);return <details><summary>Visit pricing</summary>{data.loading?<Loading/>:data.error?<ErrorNotice error={data.error} retry={data.reload}/>:data.data&&<Editor key={data.data.revision} propertyId={propertyId} rules={data.data} onSaved={data.reload}/>}</details>;}

type CommonRules={hostCents:number|null;poolCents:number|null;revision:number};
const dollars=(cents:number|null)=>cents==null?'':(cents/100).toFixed(2);
function CommonEditor({rules,propertyId,onSaved}:{rules:CommonRules;propertyId:string;onSaved:()=>void}){
 const [host,setHost]=useState(dollars(rules.hostCents)),[pool,setPool]=useState(dollars(rules.poolCents));
 const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(),[saved,setSaved]=useState(false);const receipt=useRef<{input:string;key:string}|null>(null);
 const hostCents=Math.round(Number(host)*100),poolCents=Math.round(Number(pool)*100);
 const valid=host!==''&&pool!==''&&Number.isFinite(hostCents)&&hostCents>=0&&poolCents>=2&&poolCents%2===0;
 return <form className={styles.editor} onSubmit={async e=>{e.preventDefault();if(busy||!valid)return;setBusy(true);setError(undefined);setSaved(false);const body={rules:{hostCents,poolCents},revision:rules.revision};const input=JSON.stringify(body);if(receipt.current?.input!==input)receipt.current={input,key:crypto.randomUUID()};try{await request(`/properties/${propertyId}/common-pricing`,{body,key:receipt.current.key});setSaved(true);onSaved();}catch(e){setError(e);}finally{setBusy(false);}}}>
  <div className={styles.cards}><label>Host charge (USD)<input required inputMode="decimal" value={host} onChange={e=>setHost(e.target.value)}/></label><label>Cleaner pay (USD)<input required inputMode="decimal" value={pool} onChange={e=>setPool(e.target.value)}/></label></div>
  {(host!==''||pool!=='')&&!valid&&<p role="alert" className="bloom-notice">Enter a host charge and an even-cent cleaner pay.</p>}
  <button className="bloom-button" disabled={busy||!valid}>Save pricing</button>{saved&&<p role="status">Saved.</p>}{error!=null&&<ErrorNotice error={error}/>}
 </form>;
}
/** Admins only: Bloom's price for a common-space cleaning of this house. */
export function CommonSpacePricing({propertyId}:{propertyId:string}){const load=useCallback((signal:AbortSignal)=>request<CommonRules>(`/properties/${propertyId}/common-pricing`,{signal}),[propertyId]);const data=useResource(load);return <details><summary>Common-space cleaning pricing</summary>{data.loading?<Loading/>:data.error?<ErrorNotice error={data.error} retry={data.reload}/>:data.data&&<CommonEditor key={data.data.revision} propertyId={propertyId} rules={data.data} onSaved={data.reload}/>}</details>;}
