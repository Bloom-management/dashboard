'use client';

import { useEffect, useRef, useState } from 'react';
import {Modal} from './primitives';
import choice from '../ui/choice-card.module.css';
import { Input } from '../ui/input';
import styles from './location-dropdown.module.css';

export function LocationDropdown({ locations, value, onValueChange, label, placeholder = 'Choose city', disabled = false, searchLabel = 'Search locations', emptyLabel, ariaInvalid, describedBy }: {
  locations: readonly { id: string; name: string; badge?: string; unavailableReason?: string; disabled?: boolean }[];
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  placeholder?: string;
  disabled?: boolean;
  searchLabel?: string;
  emptyLabel?: string;
  ariaInvalid?: boolean;
  describedBy?: string;
}) {
  const [open,setOpen]=useState(false);
  const [search,setSearch]=useState('');
  const input=useRef<HTMLInputElement>(null);
  // Focus search only with a mouse/trackpad; on phones it would pop the keyboard over the list.
  useEffect(()=>{if(open&&window.matchMedia('(pointer: fine)').matches)input.current?.focus();},[open]);
  const selected=locations.find(location=>location.id===value);
  const filtered=locations.filter(location=>location.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  return <>
    <button type="button" className={styles.trigger} disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-invalid={ariaInvalid} aria-describedby={describedBy} aria-label={`${label}: ${selected?.name??placeholder}`} onClick={()=>{setSearch('');setOpen(true);}}>
      <span>{selected?.name??placeholder}</span><svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
    </button>
    {open&&<Modal title={label} className={styles.dialog} onClose={()=>setOpen(false)}>
      <h2 className={styles.heading}>{label}</h2>
      <div className={styles.search}><Input ref={input} aria-label={searchLabel} placeholder={`${searchLabel}…`} value={search} onChange={event=>setSearch(event.target.value)}/></div>
      <div className={`${styles.options} ${choice.group}`} role="group" aria-label={label}>
        {filtered.map(location=><div className={styles.optionWrap} key={location.id}><button type="button" className={choice.card} data-unavailable={location.disabled||undefined} aria-disabled={location.disabled||undefined} aria-describedby={location.unavailableReason?`unit-reason-${location.id}`:undefined} aria-pressed={location.id===value} data-selected={location.id===value?'':undefined} onClick={()=>{if(location.disabled)return;onValueChange(location.id);setOpen(false);}}><span className={`${choice.label} ${styles.optionLabel}`}><span>{location.name}</span>{location.badge&&<span className={styles.optionBadge}>{location.badge}</span>}</span><span className={choice.indicator} aria-hidden="true">{location.id===value&&<span className={choice.dot}/>}</span></button>{location.unavailableReason&&<span role="tooltip" id={`unit-reason-${location.id}`} className={styles.availabilityTip}>{location.unavailableReason}</span>}</div>)}
        {!filtered.length&&<p className={styles.empty} role="status">{emptyLabel??(locations.length?'No locations found.':'No locations available.')}</p>}
      </div>
    </Modal>}
  </>;
}
