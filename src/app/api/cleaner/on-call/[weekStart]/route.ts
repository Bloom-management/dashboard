import {joinOnCallWeek,leaveOnCallWeek} from '@/server/teams/on-call';
import {response} from '@/server/db/http';
export const runtime='nodejs';
type Context={params:Promise<{weekStart:string}>};
export async function PUT(request:Request,context:Context){return response(async()=>joinOnCallWeek(request,await context.params));}
export async function DELETE(request:Request,context:Context){return response(async()=>leaveOnCallWeek(request,await context.params));}
