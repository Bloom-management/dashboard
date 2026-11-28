import type {ReactNode} from 'react';
import styles from './button-content.module.css';

/** Centered button labels with a fixed gap for optional leading/trailing icons. */
export function ButtonContent({children,icon,leading=false}:{children:ReactNode;icon?:ReactNode;leading?:boolean}) {
 const mark=icon&&<span className={styles.icon} aria-hidden="true">{icon}</span>;
 return <span className={styles.content}>{leading&&mark}<span className={styles.label}>{children}</span>{!leading&&mark}</span>;
}
