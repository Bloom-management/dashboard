/** A cleaner shown in an on-call roster. `color` backs the initials when there is no photo. */
export type OnCallPerson = { id: string; name: string; initials: string; color: string; imageUrl?: string };

export type OnCallWeek = {
 start: string;        // property-local ISO date of the Sunday
 end: string;          // property-local ISO date of the Saturday
 youIn: boolean;       // current cleaner is on call this week
 daysOff: number[];    // 0 = Sun … 6 = Sat, days the cleaner marked unavailable
 /** Other cleaners on call each day, in queue (join) order. Index 0 = Sun. */
 days: OnCallPerson[][];
};

/** GET /api/cleaner/on-call?city=&from=&to= — `today` is the city's local date. */
export type OnCallWeeks = { today: string; me: OnCallPerson; weeks: OnCallWeek[] };
