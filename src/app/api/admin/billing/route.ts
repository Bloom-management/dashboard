import { response } from '@/server/db/http';
import { adminBillingSummary } from '@/server/payouts/operations';
export async function GET() { return response(adminBillingSummary); }
