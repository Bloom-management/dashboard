'use client';
import {AdminPayouts} from './admin-payouts';

export function OwnerPayouts(){
  return <div className="admin-payouts">
    <div className="payout-header-bar"><h2>Payouts</h2></div>
    <AdminPayouts scope="owner"/>
  </div>;
}
