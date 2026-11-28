import {clerkClient} from '@clerk/nextjs/server';
import {profileAvatar} from '../../lib/avatar';
import {privilegedDatabase} from '../db/privileged';
import {databaseError} from '../db/errors';

export type JobCleaner = {id: string; slot: number; displayName: string; avatarUrl: string | null};
type Profile = {display_name: string | null; clerk_user_id: string} | null;

/** Clerk names and avatars keyed by Clerk subject. Saved display names remain available during provider outages. */
async function clerkProfiles(subjects: string[]) {
  const names = new Map<string, string>(), avatars = new Map<string, string>();
  try {
    if (subjects.length) {
      const client = await clerkClient();
      const profiles = await client.users.getUserList({userId: subjects, limit: 100});
      for (const profile of profiles.data) {
        const name = [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim() || profile.username;
        if (name) names.set(profile.id, name);
        avatars.set(profile.id, profileAvatar(profile));
      }
    }
  } catch { /* fall back to saved names */ }
  return {names, avatars};
}

/**
 * Cleaners on a job's active assignments (completion keeps them active, so for a completed job these are
 * the cleaners who did it), with Clerk names and avatars. Callers must authorize the job before calling.
 */
export async function jobCleaners(jobId: string): Promise<JobCleaner[]> {
  const db = privilegedDatabase();
  const team = await db.from('assignments').select('cleaner_id,slot,users!cleaner_id(display_name,clerk_user_id)').eq('job_id', jobId).is('ended_at', null).order('slot');
  if (team.error) databaseError(team.error);
  const rows = (team.data ?? []).map(row => ({id: row.cleaner_id as string, slot: row.slot as number, profile: row.users as unknown as Profile}));
  const {names, avatars} = await clerkProfiles(rows.flatMap(row => row.profile?.clerk_user_id ? [row.profile.clerk_user_id] : []));
  return rows.map(row => ({id: row.id, slot: row.slot, avatarUrl: avatars.get(row.profile?.clerk_user_id ?? '') ?? null, displayName: names.get(row.profile?.clerk_user_id ?? '') || row.profile?.display_name || 'Cleaner'}));
}

/** Names and avatars for Bloom user IDs the caller is already authorized to see. Unknown IDs are omitted. */
export async function cleanerIdentities(ids: string[]): Promise<Map<string, {displayName: string; avatarUrl: string | null}>> {
  const result = new Map<string, {displayName: string; avatarUrl: string | null}>();
  if (!ids.length) return result;
  const users = await privilegedDatabase().from('users').select('id,display_name,clerk_user_id').in('id', ids);
  if (users.error) databaseError(users.error);
  const rows = (users.data ?? []) as {id: string; display_name: string | null; clerk_user_id: string}[];
  const {names, avatars} = await clerkProfiles(rows.map(row => row.clerk_user_id));
  for (const row of rows) result.set(row.id, {displayName: names.get(row.clerk_user_id) || row.display_name?.trim() || 'Cleaner', avatarUrl: avatars.get(row.clerk_user_id) ?? null});
  return result;
}
