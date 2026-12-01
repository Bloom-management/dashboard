import type { CleanerJob } from '../../contracts';

/** Hints only; database time and the mutation response determine eligibility. */
export function mayWithdraw(job: Pick<CleanerJob, 'startAt' | 'withdrawalDeadlineExempt' | 'management' | 'canDecline' | 'backupAvailable'>, now: number) {
  return job.canDecline === true || job.management === 'private' || job.withdrawalDeadlineExempt === true || now <= Date.parse(job.startAt) - 6 * 60 * 60 * 1000
    || (job.backupAvailable === true && now <= Date.parse(job.startAt) - 2 * 60 * 60 * 1000);
}
/** Withdrawing hands the cleaning to an on-call backup. */
export function passesToBackup(job: Pick<CleanerJob, 'canDecline' | 'management' | 'backupAvailable'>) {
  return job.canDecline !== true && job.management !== 'private' && job.backupAvailable === true;
}
/** The withdraw button's label. */
export function withdrawLabel(job: Pick<CleanerJob, 'canDecline' | 'management' | 'backupAvailable'>) {
  return job.canDecline ? 'Decline job' : passesToBackup(job) ? 'Pass to backup' : 'Withdraw';
}
export function mayClaim(job: CleanerJob, now: number) {
  return job.management !== 'private' && job.status === 'open' && !job.reviewRequired && job.activeCleanerCount < 2 && !job.myAssignmentId && now < Date.parse(job.endAt);
}
