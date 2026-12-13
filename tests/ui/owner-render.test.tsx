import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { OwnerTimeline } from '../../src/components/bloom/owner-timeline';
import { CleanerDayDialog } from '../../src/components/bloom/cleaner-day-dialog';
import { OwnerJob } from '../../src/components/bloom/owner-job';
import { OwnerSupplySummary, OwnerSources } from '../../src/components/bloom/owner-listings';
import { OwnerTotals, OwnerPlatformShare } from '../../src/components/bloom/owner-performance';
import type { OwnerListing,OwnerMetricTotals } from '../../src/contracts/owner-hub';
import type { CleanerJob } from '../../src/contracts';
import type { CalendarAddCleaning } from '../../src/contracts/calendar-add';

test('owner calendar and details hide Bloom rates even with an older job payload',()=>{
 const job:CleanerJob={id:'j',propertyId:'p',propertyName:'Trumbull',cityId:'c',checkoutDate:'2030-01-01',startAt:'2030-01-01T16:00:00Z',endAt:'2030-01-01T20:00:00Z',timezone:'America/Detroit',status:'open',reviewRequired:false,version:1,soloRateCents:7500,sharedRateCents:3750,activeCleanerCount:1,myAssignmentId:null,myCompletedPayCents:null,changes:[],management:'bloom'};
 const cleaning:CalendarAddCleaning={...job,management:'bloom',date:job.checkoutDate,startTime:'11:00',endTime:'15:00',eligibleForCheckout:false,eligibleToMove:false,assignedCleaners:[]};
 const noop=()=>{};
 const day=(hub:'owner'|'admin',current=job)=>renderToStaticMarkup(<CleanerDayDialog date={job.checkoutDate} jobs={[current]} creation={{hub,onCreated:noop}} onSelect={noop} onClose={noop}/>);
 const detail=(current:CleanerJob)=>renderToStaticMarkup(<OwnerJob cleaning={{...cleaning,management:current.management!}} job={current} onChanged={noop} onReport={noop} onClose={noop}/>);
 for(const html of [day('owner'),detail(job)]){
  assert.match(html,/Trumbull/);
  assert.doesNotMatch(html,/Cleaner payout|\$75\.00|\$37\.50/);
 }
 assert.match(day('admin'),/\$75\.00 solo/);
 const ownTeam={...job,management:'private' as const};
 assert.match(day('owner',ownTeam),/\$75\.00 total/);
 assert.match(detail(ownTeam),/\$75\.00 total/);
 const held:CleanerJob={...job,reviewRequired:true,reviewReason:'conflict',changes:[{id:'1',type:'conflict',message:'Protected turnover',acknowledged:false}]};
 for(const html of [day('owner',held),detail(held)]){
  assert.match(html,/Confirm the cleaning schedule/);
  assert.doesNotMatch(html,/Protected turnover|conflict|View history/i);
 }
 assert.match(detail(held),/Keep schedule/);
 assert.doesNotMatch(detail({...held,reviewRequired:false}),/Confirm the cleaning schedule|Protected turnover|View history/);
});
const totals:OwnerMetricTotals={bookedNights:3,blockedNights:2,occupiedNights:5,unbookedNights:null,checkIns:1,occupancy:null,coverage:{status:'unknown',from:'2026-09-01',toExclusive:'2026-09-05',eligibleUnitNights:0,totalUnitNights:4,message:'Export horizon unknown.'},platformShare:[{platform:'airbnb',nights:3,share:.6},{platform:'unknown',nights:2,share:.4}]};
test('exactly one timeline row per selected unit even with no imported stays',()=>{
 const html=renderToStaticMarkup(<OwnerTimeline properties={[{id:'a',name:'Unit A'},{id:'b',name:'Unit B'}]} blocks={[]} from="2026-09-01" toExclusive="2026-10-01" onSelect={()=>{}}/>);
 assert.equal((html.match(/data-owner-unit=/g)||[]).length,2);assert.equal((html.match(/No stays reported/g)||[]).length,2);
});
test('incomplete coverage never renders false availability or percentage',()=>{
 const html=renderToStaticMarkup(<OwnerTotals totals={{...totals,occupancy:.99,unbookedNights:0}}/>);
 assert.match(html,/Occupancy including blocked nights<\/span><strong>N\/A/);assert.match(html,/Unbooked nights<\/span><strong>N\/A/);assert.match(html,/known observations/);assert.match(html,/Blocked \/ unattributed/);assert.match(html,/60%/);assert.doesNotMatch(html,/99%/);
});
test('listing supplies distinguish configuration from missing reports and exclude internal data',()=>{
 const listing:OwnerListing={id:'unit',name:'Local test',timezone:'America/Detroit',active:true,nightlyGuestRateCents:null,hostPayoutCents:null,currency:'USD',sources:[],supplies:[]};
 assert.match(renderToStaticMarkup(<OwnerSupplySummary listing={listing}/>),/No supplies are configured/);
 const withUnknownFields={...listing,cleanerName:'DO-NOT-RENDER',pay:7500,instructions:'SECRET',supplies:[{supplyId:'s',name:'Paper towels',level:null,reportedAt:null},{supplyId:'soap',name:'Soap',level:'low' as const,reportedAt:'2026-09-18T15:00:00Z'}]};
 const html=renderToStaticMarkup(<OwnerSupplySummary listing={withUnknownFields}/>);
 assert.match(html,/Default level · No cleaner report yet/);assert.match(html,/Low/);assert.match(html,/data-level="full"/);assert.match(html,/data-level="low"/);assert.match(html,/class="bar" data-level="low"/);assert.doesNotMatch(html,/DO-NOT-RENDER|7500|SECRET/);
});

test('listing sources show Airbnb and Vrbo with no manual sync',()=>{
 const base={propertyId:'unit',enabled:true,lastSuccessAt:null,lastAttemptAt:null,message:null};
 const listing:OwnerListing={id:'unit',name:'Local test',timezone:'America/Detroit',active:true,nightlyGuestRateCents:null,hostPayoutCents:null,currency:'USD',supplies:[],sources:[{...base,id:'airbnb-source',provider:'airbnb'},{...base,id:'vrbo-source',provider:'vrbo'}]};
 const html=renderToStaticMarkup(<OwnerSources listing={listing} onChanged={()=>{}}/>);
 assert.match(html,/Vrbo/);assert.match(html,/Airbnb/);assert.doesNotMatch(html,/Sync now/);assert.doesNotMatch(html,/public listing URL/);assert.doesNotMatch(html,/listing stays saved/);
 const share=renderToStaticMarkup(<OwnerPlatformShare totals={totals}/>);
 assert.match(share,/Share of known occupied nights/);assert.doesNotMatch(share,/not a measure of complete calendar coverage/);assert.match(share,/60%/);
});

test('same-day timeline marker is visible and names its zero-night duration',()=>{
 const html=renderToStaticMarkup(<OwnerTimeline properties={[{id:'a',name:'Unit A'}]} blocks={[{id:'same-day',propertyId:'a',propertyName:'Unit A',timezone:'America/Detroit',providers:['airbnb'],kind:'reservation',removed:false,changes:[],startDate:'2026-09-01',endDate:'2026-09-01'}]} from="2026-09-01" toExclusive="2026-10-01" onSelect={()=>{}}/>);
 assert.match(html,/same-day/);assert.match(html,/Same-day event, zero nights/);assert.match(html,/width:28px/);assert.doesNotMatch(html,/width:0%/);assert.doesNotMatch(html,/No stays reported/);
});


import {PropertyAvatarStack} from '../../src/components/bloom/property-people';
test('property avatars cap at two with accurate overflow and unchanged Bloom asset',()=>{
 const members=Array.from({length:5},(_,i)=>({id:String(i),displayName:`Owner ${i}`,imageUrl:`https://img.clerk.com/test-${i}`}));
 const html=renderToStaticMarkup(<PropertyAvatarStack bloomOwned={false} members={members}/>);
 assert.equal((html.match(/class="property-avatar"/g)||[]).length,2);assert.match(html,/>\+3</);assert.doesNotMatch(html,/alt="Owner 2"/);
 const bloom=renderToStaticMarkup(<PropertyAvatarStack bloomOwned members={members}/>);
 assert.match(bloom,/src="\/icon.svg"/);assert.match(bloom,/alt="Bloom"/);assert.doesNotMatch(bloom,/img.clerk.com/);
});

test('manual booking performance labels direct origin without inventing Airbnb attribution',()=>{
 const html=renderToStaticMarkup(<OwnerPlatformShare totals={{...totals,platformShare:[{platform:'manual',nights:5,share:1}]}}/>);
 assert.match(html,/Manual \/ direct/);assert.match(html,/5 nights/);assert.doesNotMatch(html,/<strong>Airbnb<\/strong>|<strong>Vrbo<\/strong>/);
});
