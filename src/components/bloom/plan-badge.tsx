'use client';
import type { BillingPlanId } from '../../contracts/payouts';

export const planNames: Record<BillingPlanId, string> = {
  anthurium: 'Anthurium',
  orchid: 'Orchid',
};

/** Botanical line-art outlines for Bloom host plans (Anthurium & Orchid). */
export function PlanIcon({ plan, size = 30 }: { plan: BillingPlanId; size?: number }) {
  if (plan === 'orchid') {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {/* Top dorsal sepal */}
        <path d="M16 4.2c-2.2 0-3.6 2.5-3.1 5.6.4 2.1 1.7 3.6 3.1 3.9 1.4-.3 2.7-1.8 3.1-3.9.5-3.1-.9-5.6-3.1-5.6Z" />
        {/* Lower lateral sepals */}
        <path d="M13.6 18.2c-1.8 1.5-3.2 4.1-2.1 5.8 1 1.4 3.1.4 4.1-1.9" />
        <path d="M18.4 18.2c1.8 1.5 3.2 4.1 2.1 5.8-1 1.4-3.1.4-4.1-1.9" />
        {/* Broad sweeping butterfly lateral petals */}
        <path d="M14.4 15.2C12 11.4 6.6 9.8 4.6 12.6c-1.7 2.4-.2 6.8 3.6 8 2.5.8 5-.6 6.2-2.8" fill="var(--plan-fill,#efe8fa)" />
        <path d="M17.6 15.2c2.4-3.8 7.8-5.4 9.8-2.6 1.7 2.4.2 6.8-3.6 8-2.5.8-5-.6-6.2-2.8" fill="var(--plan-fill,#efe8fa)" />
        {/* Delicate petal veins */}
        <path d="M7.5 14.4c2.1.2 4.1 1 5.6 2.1" strokeWidth="0.9" opacity="0.55" />
        <path d="M24.5 14.4c-2.1.2-4.1 1-5.6 2.1" strokeWidth="0.9" opacity="0.55" />
        {/* Central orchid labellum (lip) & throat */}
        <path d="M16 14.4c-1.5 0-2.6 1.2-2.3 3.1.3 1.9 1.3 3.4 2.3 4.3 1-.9 2-2.4 2.3-4.3.3-1.9-.8-3.1-2.3-3.1Z" fill="var(--plan-fill,#efe8fa)" />
        <circle cx="16" cy="16.4" r="0.9" fill="currentColor" stroke="none" />
        {/* Slender stem */}
        <path d="M16 22.8c-.2 2.2-.3 4.4-.2 6.2" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {/* Pointed heart-shaped spathe outline */}
      <path d="M17.2 3.2c.2 1.2-.2 2.1-1.3 3.1C11 10 6.8 14.3 7.2 19.6c.3 3.5 3.1 5.4 6.2 4.6 1-.3 1.8-.9 2.3-1.7.6 1 1.7 1.8 3.2 1.9 3.6.3 6.3-2.5 5.9-6.6-.4-4.2-3.4-8.4-6.9-11.5-.8-.7-1-1.7-.7-3.1Z" />
      {/* Subtle botanical contour veins */}
      <path d="M13.6 22.2c-2.5-.8-3.8-3.2-3.2-6.5.5-2.7 2.2-5.4 4.8-7.8" strokeWidth="0.95" opacity="0.55" />
      <path d="M18.4 22.3c2.4-.7 3.7-2.7 3.4-5.7-.3-2.6-1.6-5.2-3.7-7.4" strokeWidth="0.95" opacity="0.55" />
      {/* Angled elongated spadix rising from the notch */}
      <path d="M15.4 20.6c-.4-.3-.5-1-.3-1.8l3.7-12.1c.3-.9 1.1-1.4 1.7-1.2.6.2.9 1 .6 1.9l-3.7 12.1c-.3.9-1.2 1.5-2 1.1Z" fill="var(--plan-fill,#f7dde4)" />
      {/* Slender curving stem */}
      <path d="M15.7 22.5c-.4 2.4-.7 5-.7 7.3" />
    </svg>
  );
}

export function PlanBadge({ plan }: { plan: BillingPlanId }) {
  return (
    <span className="people-plan-badge" data-plan={plan}>
      <PlanIcon plan={plan} size={14} />
      {planNames[plan]}
    </span>
  );
}
