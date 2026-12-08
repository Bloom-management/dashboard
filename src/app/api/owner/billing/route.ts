import { response } from '@/server/db/http';
import { ownerBillingDetail } from '@/server/payouts/operations';
export async function GET() { return response(ownerBillingDetail); }
