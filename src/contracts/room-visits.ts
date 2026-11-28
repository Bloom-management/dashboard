import type {CleanerJob,CleaningRoom} from './index';
export type RoomVisit={completion:{photos:boolean;supplies:boolean;maintenance:boolean};job:CleanerJob;startedAt:string|null;canManage:boolean;hostChargeCents:number|null;rooms:{id:string;propertyId:string;identifier:string;included:boolean;state:string;date:string;instructions:string|null;access:{code?:string;entryNotes?:string;parkingNotes?:string}|null}[];spaces:(CleaningRoom&{done:boolean;scope:'room'|'shared';propertyId:string|null})[];proposals:{id:string;revision:number;state:string;oldPoolCents:number;newPoolCents:number;myAnswer:boolean|null;rooms:string[]}[];
 /** General cleanings: the house's shared entry, and whether this cleaner (assigned before the switch) may decline. */
 sharedEntry?:{entryType:'keypad'|'key'|'lockbox'|'other';code:string;entryNotes:string;version:number}|null;generalDeclinable?:boolean;
 /** Managers only: the house's shared spaces and whether the general cleaning covers each. */
 generalSpaces?:{id:string;label:string;kind:string;selected:boolean}[]};
