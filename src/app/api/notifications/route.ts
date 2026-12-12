import {currentUser} from '@/server/auth/session';
import {incomingTeamInvitations} from '@/server/teams/operations';
import {response,mutation,choice} from '../../../server/db/http';
import {userRpc} from '../../../server/db/rpc';
import {BackendError} from '../../../server/db/errors';
import {mergeNotificationPage,type InboxPage} from '@/server/notifications/inbox';

type HubScope = 'admin' | 'owner' | 'cleaner';
const matchesHub = (href: string, hub: HubScope) =>
  hub === 'cleaner' ? href.startsWith('/cleaner') || href.startsWith('/team-invitations')
  : hub === 'owner' ? href.startsWith('/owner') || href.startsWith('/invitations')
  : true;

async function allInboxItems() {
  const items: InboxPage['items'] = [];
  for (let offset = 0; ; offset += 10) {
    const page = await userRpc<InboxPage>('bloom_notification_inbox', { p_offset: offset });
    items.push(...page.items);
    if (!page.items.length || offset + page.items.length >= page.total) break;
  }
  return items;
}

export async function GET(request:Request){return response(async()=>{
 const params = new URL(request.url).searchParams;
 const offset=Number(params.get('offset')??0);if(!Number.isInteger(offset)||offset<0||offset>100000)throw new BackendError('VALIDATION_ERROR');
 const hubParam = params.get('hub');
 const hub: HubScope | null = hubParam ? choice(hubParam, ['admin', 'owner', 'cleaner'] as const) : null;
 const actor=await currentUser();
 const effectiveHub: HubScope = actor.role === 'admin' && hub ? hub : actor.role;
 // Match the authenticated identity's verified emails server-side, never a client user/email claim.
 const invitations=effectiveHub==='cleaner'?(await incomingTeamInvitations()).items.filter(item=>item.status==='pending'):[];
 const pending=invitations.map(item=>({id:`team-invite:${item.id}`,body:`You’ve been invited to clean ${item.propertyName}.`,href:'/team-invitations',dismissible:false,createdAt:item.createdAt}));
 if (actor.role === 'admin' && hub && hub !== 'admin') {
   const filtered = (await allInboxItems()).filter(item => matchesHub(item.href, hub));
   const combined = [...pending, ...filtered];
   return { items: combined.slice(offset, offset + 10), total: combined.length };
 }
 return mergeNotificationPage(offset,pending,p_offset=>userRpc<InboxPage>('bloom_notification_inbox',{p_offset}));
});}

export async function POST(request:Request){return response(async()=>{
 const {body}=await mutation(request,['id','all','hub']);
 const hub: HubScope | null = body.hub !== undefined ? choice(body.hub, ['admin', 'owner', 'cleaner'] as const) : null;
 if(body.all===true){
  if(body.id!==undefined)throw new BackendError('VALIDATION_ERROR');
  const actor = await currentUser();
  const items = await allInboxItems();
  const ids = items.filter(item => item.dismissible && (actor.role !== 'admin' || !hub || hub === 'admin' || matchesHub(item.href, hub))).map(item => item.id);
  for(const id of ids)await userRpc('bloom_notification_dismiss',{p_id:id});
  return {cleared:ids.length};
 }
 if(typeof body.id!=='string'||body.id.length>100)throw new BackendError('VALIDATION_ERROR');
 return userRpc('bloom_notification_dismiss',{p_id:body.id});
});}
