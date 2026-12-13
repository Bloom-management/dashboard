export const paymentMethods = ['ACH','Zelle','Cash App','Venmo','PayPal','Cash','Bank transfer','Other'] as const;
export type PaymentMethod = typeof paymentMethods[number];
export type PaymentRail = 'manual' | 'ach';
export type SettlementStatus = 'pending' | 'processing' | 'settled' | 'failed' | 'returned';
export type PayoutAccountStatus = 'not_connected' | 'onboarding' | 'verified' | 'restricted';
export type PayoutAccountSummary = { status:PayoutAccountStatus; payoutsEnabled:boolean; bankName:string|null; bankLast4:string|null };
export type BillingMethodStatus = 'not_connected' | 'pending' | 'active' | 'revoked';
export type OwnerBillingMethodSummary = { status:BillingMethodStatus; autopayEnabled:boolean; bankName:string|null; bankLast4:string|null };

export type PayoutPerson = { id:string; name:string; avatarUrl?:string|null; preferredMethod:PaymentMethod|null; totalDueCents:number; paidToDateCents?:number; reviewCount:number; payoutAccount?:PayoutAccountSummary };
export type PayoutSummary = { people:PayoutPerson[]; totalOutstandingCents:number; paidToDateCents?:number; reviewCount:number; unassignedReviewCount:number; achEnabled?:boolean };
export type PayoutAdjustment = { id:string; amountCents:number; reason:string; enteredBy:string; createdAt:string };
export type PayoutCleaning = { id:string; jobId:string; propertyName:string; cleaningDate:string; participation:'solo'|'shared'; originalEarningsCents:number|null; adjustmentCents:number; paidCents:number; remainingCents:number|null; status:'unpaid'|'partial'|'paid'|'review'; reviewReason:string|null; comments:string|null; adjustments:PayoutAdjustment[] };
export type PayoutPayment = { id:string; amountCents:number; method:PaymentMethod; rail?:PaymentRail; settlementStatus?:SettlementStatus; estimatedArrivalDate?:string|null; failureMessage?:string|null; paymentDate:string; note:string|null; enteredBy:string; createdAt:string; allocations:{cleaningId:string; amountCents:number; propertyName:string; cleaningDate:string}[]; voidedAt:string|null; voidedBy:string|null; voidReason:string|null };
export type PayoutDetail = PayoutPerson & { cleanings:PayoutCleaning[]; payments:PayoutPayment[] };
export type RecordPaymentInput = { amountCents:number; method:PaymentMethod; paymentDate:string; note?:string; allocations:{cleaningId:string;amountCents:number}[] };

export type PayerPayouts = {payerId:string|null;payerName:string;payerType:'bloom'|'owner';detail:PayoutDetail};
export type CleanerPayouts = PayoutDetail & { nextPayoutAt:string; payoutTimezone:string; payers?:PayerPayouts[]; achEnabled?:boolean };

export type BillingPlanId = 'anthurium' | 'orchid';
export type BillingPlanTier = {
  id: BillingPlanId;
  name: 'Anthurium' | 'Orchid';
  tagline: string;
  price: string;
  cadence: string;
  badge?: string;
  leadIn?: string;
  features: readonly string[];
};
export const billingPlans: readonly BillingPlanTier[] = [
  {
    id: 'anthurium',
    name: 'Anthurium',
    tagline: 'Run every listing in one place',
    price: '$20',
    cadence: 'Per listing per month. Included at no charge with Bloom cleaning or cohosting.',
    badge: 'Included',
    features: [
      'Unified calendar synced with 80+ listing channels',
      'Cleaner check-in and check-out tracking',
      'Photo logs from every turnover',
      'Guest notes',
      'Inventory tracking with low-supply alerts',
    ],
  },
  {
    id: 'orchid',
    name: 'Orchid',
    tagline: 'A digital cohost for your guests',
    price: '$80',
    cadence: 'Per month, billed monthly in advance.',
    leadIn: 'Everything in Anthurium, plus:',
    features: [
      "Digital cohost agent that replies to guests in Host's name",
      'Late-night guest responses',
      'Guest inquiries',
      'Availability questions',
    ],
  },
] as const;
export type BillingPlan = { id:BillingPlanId; name:'Anthurium'|'Orchid'; status:'active' };
export type BillingHouse = { id:string; address:string; name:string|null; kind:'room_house'|'entire_home'; roomCount:number|null };
export type OwnerBillingCharge = { id:string; kind:'cleaning'|'cohosting'|'adjustment'; description:string; serviceDate:string; propertyName:string|null; amountCents:number; paidCents:number; remainingCents:number; status:'unpaid'|'partial'|'paid'; createdAt:string };
export type OwnerBillingPayment = { id:string; amountCents:number; method:PaymentMethod; rail:PaymentRail; settlementStatus:SettlementStatus; paymentDate:string; estimatedArrivalDate:string|null; note:string|null; failureMessage:string|null; voidedAt:string|null; voidReason:string|null; createdAt:string };
export type OwnerBillingAccount = { id:string; name:string; avatarUrl?:string|null; balanceDueCents:number; paidToDateCents:number; billingMethod:OwnerBillingMethodSummary };
export type AdminOwnerBillingSummary = { achEnabled:boolean; totalOutstandingCents:number; collectedToDateCents:number; owners:OwnerBillingAccount[] };
export type OwnerBillingDetail = { achEnabled:boolean; ownerId:string; balanceDueCents:number; paidToDateCents:number; billingMethod:OwnerBillingMethodSummary; plan?:BillingPlan; houses?:BillingHouse[]; charges:OwnerBillingCharge[]; payments:OwnerBillingPayment[] };
