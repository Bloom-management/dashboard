import 'server-only';
import type { CleanerJob, LocalDate, SessionUser, OwnerCalendarBlock } from '../../contracts';
import { DEFAULT_AVATAR } from '../../lib/avatar';
import { userRpc } from '../db/rpc';

async function hydrateBackupAvatars(jobs: CleanerJob[]): Promise<CleanerJob[]> {
  const ids = [...new Set(jobs.flatMap(job => (job.nextBackup?.id ? [job.nextBackup.id] : [])))];
  if (!ids.length) return jobs;
  try {
    const { cleanerIdentities } = await import('./cleaner-identities');
    const profiles = await cleanerIdentities(ids);
    return jobs.map(job => {
      if (!job.nextBackup) return job;
      const profile = profiles.get(job.nextBackup.id);
      if (!profile) return job;
      const avatarUrl = profile.avatarUrl && profile.avatarUrl !== DEFAULT_AVATAR ? profile.avatarUrl : null;
      return { ...job, nextBackup: { ...job.nextBackup, name: profile.displayName || job.nextBackup.name, avatarUrl } };
    });
  } catch {
    return jobs;
  }
}

export type CityChangeRequest = {
  id: string; cleaner_id: string; requested_city_id: string;
  status: 'pending' | 'approved' | 'rejected'; resolved_by: string | null; resolved_at: string | null;
};
export const onboardCleaner = (cityId: string, key: string) => userRpc<SessionUser>('bloom_onboard', { p_city: cityId, p_key: key });
export const requestCityChange = (cityId: string, key: string) => userRpc<CityChangeRequest>('bloom_city_request', { p_city: cityId, p_key: key });
export async function listJobs(from: LocalDate, to: LocalDate): Promise<CleanerJob[]> {
  return hydrateBackupAvatars(await userRpc<CleanerJob[]>('bloom_jobs', { p_from: from, p_to: to }));
}
export const ownerCalendar = (from: LocalDate, to: LocalDate) => userRpc<OwnerCalendarBlock[]>('bloom_owner_calendar', { p_from: from, p_to: to });
export async function jobAction(jobId: string, action: 'claim' | 'withdraw' | 'complete', key: string, comment?: string): Promise<CleanerJob> {
  const [hydrated] = await hydrateBackupAvatars([await userRpc<CleanerJob>('bloom_job_action', { p_job: jobId, p_action: action, p_key: key, p_payload: comment === undefined ? {} : { comment } })]);
  return hydrated;
}
