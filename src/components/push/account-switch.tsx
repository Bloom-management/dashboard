'use client';
/* Opening a notification for another signed-in account switches to it automatically, then confirms with an undoable notice. */
import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useSession,useSessionList} from '@clerk/nextjs';
import {ProfileAvatar} from '../bloom/profile-menu';
import {NotificationAccountSwitch} from './notification-open';

const key='bloom-account-switch';
const visibleFor=4000;
type Switched={name:string;role:string;imageUrl:string|null;previous:string|null};
const roles:Record<string,string>={admin:'Admin',owner:'Owner',cleaner:'Cleaner'};
const go=(router:ReturnType<typeof useRouter>,decorate:(url:string)=>string,url:string)=>{const target=decorate(url);if(/^https?:/.test(target))location.assign(target);else router.replace(target);};

/** The confirmation shown after an automatic account switch. Shared by the app and the design gallery. */
export function AccountSwitchedNotice({name,role,imageUrl,onUndo,leaving}:{name:string;role:string;imageUrl?:string|null;onUndo?:()=>void;leaving?:boolean}){
 return <div className={`bloom-account-switched${leaving?' leaving':''}`} role="status">
  <ProfileAvatar className="bloom-account-switched-avatar" name={name} imageUrl={imageUrl}/>
  <span className="bloom-account-switched-label">Switched to {name}{role?` · ${role}`:''}</span>
  {onUndo&&<button type="button" className="bloom-account-switched-undo" onClick={onUndo}>Undo</button>}
 </div>;
}

/** Switches to the signed-in session that owns the notification. Falls back to the manual screen when that account is not on this device. */
export function NotificationAutoSwitch({subject,destination,returnTo}:{subject:string;destination:string;returnTo:string}){
 const {isLoaded,sessions,setActive}=useSessionList();
 const {session:current}=useSession();
 const router=useRouter();
 const started=useRef(false);
 const [failed,setFailed]=useState(false);
 const target=isLoaded?sessions.find(item=>item.user?.id===subject):undefined;
 useEffect(()=>{
  if(!isLoaded||!target||started.current)return;
  started.current=true;
  const user=target.user!;
  const note:Switched={name:user.firstName||user.fullName||user.username||'your other account',role:roles[destination.split(/[/?]/)[1]]??'',imageUrl:user.hasImage?user.imageUrl:null,previous:current?.id??null};
  sessionStorage.setItem(key,JSON.stringify(note));
  setActive({session:target.id,navigate:async({decorateUrl})=>go(router,decorateUrl,destination)}).then(()=>window.dispatchEvent(new Event(key)),()=>{sessionStorage.removeItem(key);setFailed(true);});
 },[isLoaded,target,current,destination,router,setActive]);
 if(isLoaded&&(!target||failed))return <NotificationAccountSwitch returnTo={returnTo}/>;
 return <main className="bloom-cleaner bloom-push-verification" aria-busy="true"/>;
}

/** The notice as it appears after a switch: slides in, leaves after a few seconds, and Undo leaves at once. */
export function AccountSwitchBanner({name,role,imageUrl,onUndo,onDone}:{name:string;role:string;imageUrl?:string|null;onUndo?:()=>void;onDone:()=>void}){
 const [leaving,setLeaving]=useState(false);
 const done=useRef(onDone);done.current=onDone;
 useEffect(()=>{if(!leaving)return;const timer=window.setTimeout(()=>done.current(),400);return()=>window.clearTimeout(timer);},[leaving]);
 useEffect(()=>{const timer=window.setTimeout(()=>setLeaving(true),visibleFor);return()=>window.clearTimeout(timer);},[]);
 const undo=onUndo?()=>{setLeaving(true);onUndo();}:undefined;
 return <div className="bloom-account-switched-viewport"><AccountSwitchedNotice name={name} role={role} imageUrl={imageUrl} onUndo={leaving?undefined:undo} leaving={leaving}/></div>;
}

/** Mounted once in the root layout: shows the notice after a switch, including across a full page load. */
export function AccountSwitchNotice(){
 const {isLoaded,sessions,setActive}=useSessionList();
 const router=useRouter();
 const [note,setNote]=useState<(Switched&{shown:number})|null>(null);
 useEffect(()=>{
  const read=()=>{const raw=sessionStorage.getItem(key);if(!raw)return;sessionStorage.removeItem(key);try{setNote({...JSON.parse(raw),shown:Date.now()});}catch{/* Ignore malformed state. */}};
  read();window.addEventListener(key,read);return()=>window.removeEventListener(key,read);
 },[]);
 if(!note)return null;
 const previous=isLoaded&&note.previous?sessions.find(item=>item.id===note.previous):undefined;
 // Undo returns to the account that was active before the switch.
 const undo=previous&&setActive?()=>void setActive({session:previous.id,navigate:async({decorateUrl})=>go(router,decorateUrl,'/')}):undefined;
 return <AccountSwitchBanner key={note.shown} name={note.name} role={note.role} imageUrl={note.imageUrl} onUndo={undo} onDone={()=>setNote(null)}/>;
}
