import {onCallWeeks} from '@/server/teams/on-call';
import {response} from '@/server/db/http';
export const runtime='nodejs';
export async function GET(request:Request){return response(async()=>onCallWeeks(request));}
