import type { MaintenanceAnswer, MaintenanceReport } from './maintenance';
/** Contract v1. Main/integration owns changes; no database row types in UI. */
export type Role = 'admin' | 'owner' | 'cleaner';
export type PhotoCategory = 'bedrooms' | 'bathrooms' | 'kitchen' | 'living_room';
export type Provider = 'airbnb' | 'vrbo';
export type LocalDate = string; // YYYY-MM-DD; validate at runtime
export type Instant = string; // ISO8601 UTC; validate at runtime
export type SessionUser = { id: string; role: Role; displayName: string; approvedCityId: string | null; bloomPoolStatus?: 'none' | 'pending' | 'approved' | 'rejected'; bloomNetworkEnabled?: boolean };
export type ReviewReason = 'cancelled' | 'removed' | 'extended' | 'shortened' | 'conflict' | 'changed';
export type InlineChange = {
  id: string; type: 'changed' | 'removed' | 'conflict'; message: string; acknowledged: boolean;
  beforeStartDate?: LocalDate | null; beforeEndDate?: LocalDate | null; afterStartDate?: LocalDate | null; afterEndDate?: LocalDate | null;
};
export type CleanerJob = { houseId?:string|null;scopeRevision?:number;roomIdentifiers?:string[];propertyIds?:string[];
  id: string; propertyId: string; propertyName: string; cityId: string;
  checkoutDate: LocalDate; startAt: Instant; endAt: Instant; timezone: string;
  /** Next guest arrival after this cleaning; null when no stay is booked. */
  checkInAt?: Instant | null;
  /** True once a cleaner has started this cleaning. */
  started?: boolean;
  status: 'open' | 'completed' | 'cancelled'; reviewRequired: boolean; version: number;
  /** When a cancelled cleaning was replaced by a stay extension/date change, the new checkout date. */
  movedToDate?: LocalDate | null;
  /** Why a held cleaning needs review; null when it does not. */
  reviewReason?: ReviewReason | null;
  /** A room visit switched to a cleaning of the shared spaces only. */
  generalCleaning?: boolean;
  /** Why a common-space cleaning's rooms dropped out, when it came from a booking change. */
  generalReason?: ReviewReason | null;
  soloRateCents: number; sharedRateCents: number; activeCleanerCount: number;
  myAssignmentId: string | null; myCompletedPayCents: number | null;
  management?: 'bloom' | 'private'; payerId?: string | null; payerName?: string;
  capacity?: number; compensationMode?: 'equal' | 'individual'; myAgreedPayCents?: number | null;
  staffingNeedsResolution?: boolean; bloomCoverageRequested?: boolean;
  withdrawalDeadlineExempt?: boolean;
  /** An on-call backup is free for this cleaning, so it can be passed on up to two hours before start. */
  backupAvailable?: boolean;
  /** Next eligible on-call backup cleaner in queue for this open Bloom cleaning. */
  nextBackup?: { id: string; name: string; avatarUrl?: string | null } | null;
  canDecline?: boolean;
  jobInstructions?: string;
  changes: InlineChange[];
};
/** Deliberately excludes cleaner, assignment, pay, photo and feed-secret fields. */
export type OwnerCalendarBlock = {
  label?: 'Direct booking';
  id: string; propertyId: string; propertyName: string; timezone: string;
  startDate: LocalDate; endDate: LocalDate; providers: (Provider | 'manual')[]; bookingId?: string; source?: 'manual';
  kind: 'reservation' | 'blocked' | 'unknown'; removed: boolean; changes: InlineChange[];
};
export type JobPhoto = { noteContext?: 'supplies'|'maintenance'|'guest'|null; roomId?: string | null; uploaderName?: string; id: string; jobId: string; uploaderId: string; category: PhotoCategory; createdAt: Instant; state: 'pending' | 'ready' };
export type NormalizedCalendarEvent = {
  uid: string; recurrenceKey: string; startDate: LocalDate; endDate: LocalDate;
  kind: 'reservation' | 'blocked' | 'unknown'; contentHash: string;
};
export type SyncResult = { runId: string; created: number; updated: number; removed: number; unchanged: number; conflicts: number };
export type ErrorCode = 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'CITY_MISMATCH' | 'JOB_FULL' | 'ALREADY_ASSIGNED' | 'WITHDRAWAL_DEADLINE' | 'INVALID_STATE' | 'REVIEW_REQUIRED' | 'PHOTO_COVERAGE_REQUIRED' | 'CONFLICT' | 'SOURCE_UNAVAILABLE' | 'CONFIGURATION_ERROR';
export type ApiResult<T> = { data: T } | { error: { code: ErrorCode; message: string; requestId: string; details?: Record<string, unknown> } };

/** Admin-only occupancy review; never includes feed URLs, guest details or raw event identities. */
export type CalendarReviewEntry = {
  evidence?: 'airbnb-reservation-link' | 'observed-block' | 'unverified';
  id: string; sourceId: string; provider: Provider; startDate: LocalDate; endDate: LocalDate;
  kind: 'reservation' | 'blocked' | 'unknown'; status: 'active' | 'removed';
  reviewRequired: boolean; missingReason: 'horizon_unknown' | null; manualReturn?: 'confirmed' | 'ambiguous' | null;
  changes?: InlineChange[];
};
export type CalendarReviewPage = { items: CalendarReviewEntry[]; nextCursor: string | null };

export type SupplyLevel = 'full' | 'moderate' | 'low' | 'empty' | 'not_found';
export type CleaningRoom = { id: string; type: PhotoCategory; label: string; requiredPhoto: true };
export type CleaningSupply = { id: string; name: string };
export type CleaningConfig = { version: number; rooms: CleaningRoom[]; supplies: CleaningSupply[] };
export type GuestReview = {rating: number; comment: string};
export type CompletionInput = { handoffRevision?:number; guestReview?: GuestReview; configVersion: number; answers: { supplyId: string; level: SupplyLevel }[]; notes: string; maintenance?:MaintenanceAnswer[] };
export type CompletionReceipt = { guestReview?: GuestReview; maintenance?:MaintenanceAnswer[]; jobId: string; eventId: string; completedAt: string; completedBy: string; notes: string; reports: { supplyId: string; name: string; level: SupplyLevel }[] };
export type CompletionResult = { job: CleanerJob; receipt: CompletionReceipt };
export type JobJourney = { previousMaintenance?:MaintenanceReport[]; job: CleanerJob; config: CleaningConfig | null; startedAt: string | null; startedBy: string | null; previousReports: { supplyId: string; level: SupplyLevel; reportedAt: string }[]; receipt: CompletionReceipt | null };
