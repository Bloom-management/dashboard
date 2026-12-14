import type {Role} from '../../contracts';
import {BackendError} from '../db/errors';
type Invite={id:string;emailAddress:string;status:string;createdAt:number;publicMetadata:Record<string,unknown>|null};
export function invitationRole(invite:Invite):Role|null{
 const meta=invite.publicMetadata?.bloomInvite as Record<string,unknown>|undefined;
 if(meta?.email!==invite.emailAddress.toLowerCase()||typeof meta.actor!=='string'||typeof meta.key!=='string')return null;
 return meta.role==='admin'||meta.role==='owner'||meta.role==='cleaner'?meta.role:null;
}
export function pendingPeople(invites:Invite[]){
 const seen=new Set<string>();return [...invites].sort((a,b)=>b.createdAt-a.createdAt).filter(invite=>{const email=invite.emailAddress.toLowerCase();if(invite.status!=='pending'||seen.has(email))return false;seen.add(email);return true;}).map(invite=>({id:invite.id,email:invite.emailAddress,role:invitationRole(invite),createdAt:invite.createdAt}));
}
export async function pendingPeopleWithoutAccounts(invites:Invite[],lookup:(emails:string[])=>Promise<string[]>){
 const people=pendingPeople(invites);
 const existing=new Set<string>();
 for(let i=0;i<people.length;i+=100){
  const matches=await lookup(people.slice(i,i+100).map(person=>person.email));
  for(const email of matches)existing.add(email.toLowerCase());
 }
 return people.filter(person=>!existing.has(person.email.toLowerCase()));
}
export function resendRole(invite:Invite){const role=invitationRole(invite);if(invite.status!=='pending')throw new BackendError('INVALID_STATE');return role;}

export function resendMetadata(invite:Invite,actor:string,key:string){
 resendRole(invite);
 return {...invite.publicMetadata,bloomResend:{key,actor,email:invite.emailAddress.toLowerCase(),invitationId:invite.id}};
}
