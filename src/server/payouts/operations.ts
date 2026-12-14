import { BackendError } from '@/server/db/errors';
import 'server-only';
import { authenticatedDatabase, currentUser, requireAdmin } from '@/server/auth/session';
import { mutation, uuid } from '@/server/db/http';
import { userRpc } from '@/server/db/rpc';
import { adminOwnerIdentities, cleanerIdentities } from '@/server/jobs/cleaner-identities';
import { profileName } from '@/server/auth/profile-name';
import type { AdminOwnerBillingSummary, BillingHouse, CleanerPayouts, OwnerBillingDetail, PayoutDetail, PayoutSummary } from '@/contracts/payouts';

async function withAvatars<T extends {id:string;name:string}>(people:T[],adminBilling=false) {
  const result = [];
  for (let i=0; i<people.length; i+=100) {
    const batch = people.slice(i,i+100);
    const lookup=adminBilling?adminOwnerIdentities:cleanerIdentities;
    const profiles = await lookup(batch.map(person=>person.id)).catch(()=>null);
    result.push(...batch.map(person=>{
      const profile=profiles?.get(person.id);
      const name=adminBilling?profile?.displayName||profileName(person.name)||'Unnamed owner':person.name;
      return {...person,name,avatarUrl:profile?.avatarUrl??null};
    }));
  }
  return result;
}
async function payoutList(rpc:'bloom_admin_payouts'|'bloom_owner_payouts') {
  const summary=await userRpc<PayoutSummary>(rpc);
  return {...summary,people:await withAvatars(summary.people)};
}
export async function payoutSummary() {
  await requireAdmin();
  return payoutList('bloom_admin_payouts');
}
export async function payoutDetail(cleanerId: string) {
  await requireAdmin();
  return userRpc<PayoutDetail>('bloom_admin_payouts', { p_cleaner: uuid(cleanerId) });
}
export async function payoutMutation(request: Request, cleanerId: string, action: 'payment'|'adjustment'|'void'|'preference', paymentId?: string) {
  await requireAdmin();
  const fields = { payment:['amountCents','method','paymentDate','note','allocations'], adjustment:['cleaningId','amountCents','totalCents','reason'], void:['reason'], preference:['method'] };
  const { body, key } = await mutation(request, fields[action]);
  return userRpc<{id:string}>('bloom_admin_payout_action', { p_cleaner:uuid(cleanerId), p_action:action, p_data:paymentId ? {...body,paymentId:uuid(paymentId)} : body, p_key:key });
}

export async function cleanerPayouts() {
  const user = await currentUser();
  if (user.role !== 'cleaner' && user.role !== 'admin') throw new BackendError('FORBIDDEN');
  return userRpc<CleanerPayouts>('bloom_cleaner_payouts');
}

async function requireOwnerPayer() {
  const user = await currentUser();
  if (user.role !== 'owner' && user.role !== 'admin') throw new BackendError('FORBIDDEN');
  return user;
}
export async function ownerPayoutSummary() {
  await requireOwnerPayer();
  return payoutList('bloom_owner_payouts');
}
export async function ownerPayoutDetail(cleanerId:string) {
  await requireOwnerPayer();
  return userRpc<PayoutDetail>('bloom_owner_payouts',{p_cleaner:uuid(cleanerId)});
}
export async function ownerPayoutMutation(request:Request,cleanerId:string,action:'payment'|'adjustment'|'void'|'preference',paymentId?:string) {
  await requireOwnerPayer();
  const fields={payment:['amountCents','method','paymentDate','note','allocations'],adjustment:['cleaningId','amountCents','totalCents','reason'],void:['reason'],preference:['method']};
  const {body,key}=await mutation(request,fields[action]);
  return userRpc<{id:string}>('bloom_owner_payout_action',{p_cleaner:uuid(cleanerId),p_action:action,p_data:paymentId?{...body,paymentId:uuid(paymentId)}:body,p_key:key});
}
export async function ownerBillingDetail(): Promise<OwnerBillingDetail> {
  const user = await requireOwnerPayer();
  const detail = await userRpc<OwnerBillingDetail>('bloom_owner_billing', { p_owner: user.id });
  const { db } = await authenticatedDatabase();
  const { data: rows } = await db
    .from('properties')
    .select('id, name, address, house_id, property_owners!inner(owner_id)')
    .eq('property_owners.owner_id', user.id)
    .eq('active', true)
    .is('deleted_at', null)
    .is('archived_at', null)
    .order('address', { ascending: true });
  const grouped = new Map<string, BillingHouse>();
  for (const row of (rows ?? []) as { id:string; name:string; address:string; house_id:string|null }[]) {
    const address = row.address?.trim() || row.name;
    if (row.house_id) {
      const existing = grouped.get(`house:${row.house_id}`);
      if (existing) existing.roomCount = (existing.roomCount ?? 1) + 1;
      else grouped.set(`house:${row.house_id}`, { id: row.house_id, address, name: null, kind: 'room_house', roomCount: 1 });
    } else {
      grouped.set(`unit:${row.id}`, { id: row.id, address, name: row.name, kind: 'entire_home', roomCount: null });
    }
  }
  return {
    ...detail,
    plan: { id: 'anthurium', name: 'Anthurium', status: 'active' },
    houses: [...grouped.values()],
  };
}
export async function adminBillingSummary() {
  await requireAdmin();
  const summary=await userRpc<AdminOwnerBillingSummary>('bloom_owner_billing');
  return {...summary,owners:await withAvatars(summary.owners,true)};
}
export async function adminBillingDetail(ownerId:string) {
  await requireAdmin();
  return userRpc<OwnerBillingDetail>('bloom_owner_billing',{p_owner:uuid(ownerId)});
}
