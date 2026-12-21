import { useEffect, useRef } from 'react';
import { SETTINGS_SECTIONS, settingsHref, type SettingsSection } from './router';
import styles from './Settings.module.css';
import shared from './App.module.css';
import type { SettingsProps } from './settings/shared';
import { GeneralSettings } from './settings/GeneralSettings';
import { TrainingSettings } from './settings/TrainingSettings';
import { EquipmentSettings } from './settings/EquipmentSettings';
import { MovementSettings } from './settings/MovementSettings';
import { AuthorSettings } from './settings/AuthorSettings';
import { CollectionSettings } from './settings/CollectionSettings';
import { Logbook } from './History';
import { MemberSettings } from './settings/MemberSettings';
import { useAuth } from './data/auth';

const SECTION_LABELS: Record<SettingsSection, { title: string; blurb: string }> = {
  general: { title: 'General', blurb: 'Theme, the player’s look, and who trains here.' },
  player: { title: 'Training View', blurb: 'Units, the look of the timer, and the sound.' },
  equipment: { title: 'Equipment', blurb: 'What you own, and one spelling per item.' },
  movements: { title: 'Movements', blurb: 'Every movement, its variants and equipment.' },
  authors: { title: 'Authors', blurb: 'Who wrote your workouts, one spelling each.' },
  collections: { title: 'Collections', blurb: 'Named lists of workouts, as chips and a filter.' },
  members: { title: 'Members', blurb: 'Who signs in to this household, and what each may do.' },
  logbook: { title: 'Logbook', blurb: 'Every session played, with its scores.' },
};

/** Everything about this device and its master data, in sections: general, training view (with sound), equipment, movements, authors, collections, and the logbook of sessions. */
export function Settings(props: SettingsProps) {
  // Members is an admin's section of a server with a login (UI-35). For anyone else its address opens General.
  const auth = useAuth();
  const withMembers = props.household.mode === 'server' && auth.loginOn && auth.can('admin');
  const section = props.section === 'members' && !withMembers ? 'general' : props.section;
  const sections = SETTINGS_SECTIONS.filter(item => item !== 'members' || withMembers);
  // Whose a change on this page is: the household's, or this device's alone for a member who may not change the household's.
  const reach = props.household.mode !== 'server' ? 'Saved in this browser. '
    : section === 'general' || section === 'player' ? (auth.can('settings') ? 'Shared by every device of the household. ' : 'Your account changes these for this device only. ')
    : section === 'members' || auth.can('library') ? 'Shared by every device of the household. ' : 'Shared by every device of the household. Your account reads them. ';
  // The line under the title is one line in every section, so nothing below moves from one section to the next. Whose the changes are comes first: it is what stays where a phone cuts the line, and the whole of it is the paragraph's title.
  const lead = `${section === 'logbook' ? '' : reach}${SECTION_LABELS[section].blurb}`;
  // On a narrow screen the sections scroll sideways; the current one (the Logbook, last) is brought into view.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => { const current = nav.current?.querySelector<HTMLElement>('[aria-current=page]'); if (current && nav.current && nav.current.scrollWidth > nav.current.clientWidth) nav.current.scrollLeft = current.offsetLeft - nav.current.offsetLeft - 8; }, [section]);
  return <div className={styles.settings}>
    <div className={shared.workoutHeading}><div className={styles.heading}><div className={shared.eyebrow}><a href="#/">YOUR LIBRARY</a> <span>/</span> SETTINGS</div><h1>Make it yours</h1><p className={`${shared.description} ${styles.lead}`} title={lead}>{lead}</p></div></div>
    <div className={styles.layout}>
      <nav ref={nav} className={styles.nav} aria-label="Settings sections">
        {sections.map(item => <a key={item} href={settingsHref(item)} aria-current={item === section ? 'page' : undefined}>{SECTION_LABELS[item].title}</a>)}
      </nav>
      <div className={styles.content}>
        {section === 'general' && <GeneralSettings {...props} />}
        {section === 'player' && <TrainingSettings {...props} />}
        {section === 'equipment' && <EquipmentSettings {...props} />}
        {section === 'movements' && <MovementSettings {...props} />}
        {section === 'authors' && <AuthorSettings {...props} />}
        {section === 'collections' && <CollectionSettings {...props} />}
        {section === 'members' && <MemberSettings athletes={props.athletes} onChanged={props.household.onRefresh} />}
        {section === 'logbook' && <Logbook mode={props.household.mode} entries={props.entries} athletes={props.athletes} {...props.logbook} />}
      </div>
    </div>
  </div>;
}
