import {auth} from '@clerk/nextjs/server';
import {redirect} from 'next/navigation';
import {NotificationUnavailable} from '../../../components/push/notification-open';
import {NotificationAutoSwitch} from '../../../components/push/account-switch';
import {deviceId,pushRpc,type Delivery} from '../../../server/push/runtime';
import '../../../styles/bloom-cleaner.css';
export const dynamic='force-dynamic';
export default async function Page({searchParams}:{searchParams:Promise<{delivery?:string}>}){
 const {delivery}=await searchParams;const device=await deviceId();
 let item:Delivery|null=null;
 if(device&&delivery&&/^[a-f0-9-]{36}$/.test(delivery)){
  try{item=await pushRpc<Delivery|null>('bloom_push_delivery',{p_id:delivery,p_device:device});}catch{/* Preserve a usable destination during service downtime. */}
 }
 if(!item)return <NotificationUnavailable/>;
 const identity=await auth();const returnTo=`/notifications/open?delivery=${delivery}`;
 if(!identity.userId)redirect(`/sign-in?redirect_url=${encodeURIComponent(returnTo)}`);
 if(!/^\/(admin|owner|cleaner)(\?[^#\\]*)?$/.test(item.content.url))return <NotificationUnavailable/>;
 if(identity.userId===item.subject)redirect(item.content.url);
 // Another account signed in on this device owns the alert: switch to it automatically.
 return <NotificationAutoSwitch subject={item.subject} destination={item.content.url} returnTo={returnTo}/>;
}
