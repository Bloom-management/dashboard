/* Screens shown when a tapped notification cannot open directly. Shared by /notifications/open and the design gallery. */
import {UserButton,SignOutButton} from '@clerk/nextjs';
import Link from 'next/link';

export function NotificationUnavailable(){
 return <main className="bloom-cleaner bloom-push-verification"><section className="bloom-push-card"><h1>Bloom notifications</h1><p>This notification is no longer available. Open your inbox for current updates.</p><Link className="bloom-button" href="/">Open Bloom</Link></section></main>;
}

/** The notification belongs to another account on this device: switch to it, or sign in with it. */
export function NotificationAccountSwitch({returnTo}:{returnTo:string}){
 return <main className="bloom-cleaner bloom-push-verification"><section className="bloom-push-card"><h1>Switch accounts to view this notification</h1><p>This alert belongs to another account linked to this device. Choose that account, then continue.</p><UserButton/><Link className="bloom-button" href={returnTo}>Continue</Link><SignOutButton redirectUrl={`/sign-in?redirect_url=${encodeURIComponent(returnTo)}`}><button className="bloom-button secondary">Sign in with another account</button></SignOutButton><Link href="/">Return to Bloom</Link></section></main>;
}
