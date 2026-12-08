'use client';
import {useState} from 'react';
import {AdminPayouts,OwnerBloomBilling} from './admin-payouts';
import {SelectorPill} from './selector-pill';

export function OwnerPayouts(){
  const [section,setSection]=useState<'private'|'bloom'>('private');
  return <div className="admin-payouts">
    <div className="payout-header-bar">
      <div className="payout-header-copy"><h2>Payouts</h2><p>Manage payouts to your private cleaners and review what you owe Bloom.</p></div>
      <SelectorPill aria-label="Owner payout view">{(['private','bloom'] as const).map(tab=><button type="button" key={tab} className={`vt-btn${section===tab?' active':''}`} aria-pressed={section===tab} onClick={()=>setSection(tab)}>{tab==='private'?'Private cleaners':'Bloom billing'}</button>)}</SelectorPill>
    </div>
    {section==='private'?<AdminPayouts scope="owner"/>:<OwnerBloomBilling/>}
  </div>;
}
