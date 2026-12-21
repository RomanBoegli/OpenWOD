import { useState } from 'react';
import type { Sex } from '../../../packages/domain/src/prescription';
import { ATHLETE_NAME_MAX, type Athlete } from '../../../packages/household/src/athletes';
import { useAuth } from './data/auth';
import { athleteHref } from './router';
import type { AthleteData } from './data/use-athletes';
import type { DeviceLineup } from './lineup';
import { LineupControl } from './LineupControl';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { FormDialog } from './settings/FormDialog';
import { Badge, MasterList } from './settings/MasterList';
import { plural } from './settings/shared';
import settings from './Settings.module.css';
import shared from './App.module.css';
import styles from './Athletes.module.css';

const LOADS: [Sex, string][] = [['men', 'Men'], ['women', 'Women']];

/** Whose amounts an athlete is shown, as two buttons that hold their place: the choice is written at once, like every operation on an athlete. */
export function LoadsChoice({ athlete, onChange, compact }: { athlete: Pick<Athlete, 'id' | 'name' | 'loads'>; onChange: (loads: Sex) => void; /** In a list row: as high as the row's buttons, not as a form field. */ compact?: boolean }) {
  return <div className={`${shared.segmented} ${styles.loads}`} data-compact={compact || undefined} data-two role="radiogroup" aria-label={`Loads shown for ${athlete.name}`}>{LOADS.map(([sex, label]) => <label key={sex} data-checked={athlete.loads === sex}><input type="radio" name={`loads-${athlete.id}`} value={sex} checked={athlete.loads === sex} onChange={() => onChange(sex)} />{label}</label>)}</div>;
}

/**
 * The athletes of the household (UI-37): who trains here, with or without a login. Everybody sets whose loads an
 * athlete is shown. Adding, renaming and removing are an admin's where the server has a login, and an account also
 * renames the athlete it trains as. A removed athlete stays on their sessions and can be brought back.
 */
export function Athletes({ athletes, lineup }: { athletes: AthleteData; /** Who trains on this device (UI-36): shown here as beside every Start. */ lineup: DeviceLineup }) {
  const auth = useAuth();
  const mayManage = auth.can('admin');
  const own = auth.account?.athleteId;
  const [form, setForm] = useState<{ id?: string; name: string; loads: Sex }>();
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<Athlete>();
  const removed = athletes.all.filter(athlete => athlete.archivedAt);
  const name = form?.name.trim() ?? '';
  const save = async () => {
    if (!form || !name || saving) return;
    setSaving(true);
    // The form closes when the change is in, or waits safely for the household; a refusal says why in the page's notice.
    try { if (form.id) await athletes.apply({ type: 'rename', id: form.id, name }); else await athletes.create(name, form.loads); setForm(undefined); } finally { setSaving(false); }
  };

  return <div className={styles.page}>
    <div className={shared.workoutHeading}><div><div className={shared.eyebrow}><a href="#/">YOUR LIBRARY</a> <span>/</span> ATHLETES</div><h1>Who trains here</h1><p className={shared.description}>The people of this household who train, with or without a login. Each has a page with their bests, one-rep maxes and load levels.</p></div></div>
    <div className={settings.content}>
      {athletes.active.length > 0 && <section className={settings.card} aria-labelledby="lineup-card-title">
        <h2 id="lineup-card-title">On this device</h2>
        <p className={settings.hint}>Who trains here: lane A and lane B, remembered on this device and shown beside every Start. A session keeps who trained from its start.</p>
        <div className={settings.rowActions}><LineupControl device={lineup} pair /></div>
      </section>}
      <section className={settings.card} aria-labelledby="athletes-title">
        <div className={settings.cardHeading}><h2 id="athletes-title">Athletes</h2><span className={settings.hint}>{plural(athletes.active.length, 'athlete')}{athletes.waiting > 0 ? ` · ${plural(athletes.waiting, 'change')} waiting to upload` : ''}</span></div>
        {mayManage && <div className={settings.listTop}><span /><button type="button" className={shared.primaryButton} onClick={() => setForm({ name: '', loads: 'men' })}><Icon name="plus" size={16} />New athlete</button></div>}
        <MasterList label="Athletes" actionsWidth="170px" empty={mayManage ? 'Nobody yet. Until an athlete is added, the lanes are named in Settings and a session names nobody.' : 'Nobody yet. An admin adds the athletes.'}
          columns={[{ key: 'name', caption: 'Athlete' }, { key: 'loads', caption: 'Loads shown for', width: '190px' }]}
          rows={athletes.active.map(athlete => ({
            id: athlete.id,
            cells: {
              name: <><strong><a className={styles.nameLink} href={athleteHref(athlete.id)}>{athlete.name}</a></strong>{athlete.id === own && <Badge>you</Badge>}{athletes.links[athlete.id] && athlete.id !== own && <small>Signs in as {athletes.links[athlete.id].name}</small>}</>,
              loads: <LoadsChoice compact athlete={athlete} onChange={loads => void athletes.apply({ type: 'loads', id: athlete.id, loads })} />,
            },
            actions: <>
              {(mayManage || athlete.id === own) && <button type="button" className={shared.quietButton} aria-label={`Rename ${athlete.name}`} onClick={() => setForm({ id: athlete.id, name: athlete.name, loads: athlete.loads })}><Icon name="edit" size={14} /><span className={styles.renameWord}>Rename</span></button>}
              {mayManage && <button type="button" className={shared.quietButton} aria-label={`Remove ${athlete.name}`} onClick={() => setRemoving(athlete)}><Icon name="trash" size={14} /></button>}
            </>,
          }))} />
      </section>
      {mayManage && removed.length > 0 && <section className={settings.card} aria-labelledby="removed-title">
        <h2 id="removed-title">Removed</h2>
        <p className={settings.hint}>Gone from every picker, and still named on the sessions they trained in.</p>
        <MasterList label="Removed athletes" actionsWidth="120px" empty="" columns={[{ key: 'name', caption: 'Athlete' }]}
          rows={removed.map(athlete => ({ id: athlete.id, muted: true, cells: { name: <strong><a className={styles.nameLink} href={athleteHref(athlete.id)}>{athlete.name}</a></strong> }, actions: <button type="button" className={shared.quietButton} aria-label={`Restore ${athlete.name}`} onClick={() => void athletes.apply({ type: 'restore', id: athlete.id })}><Icon name="undo" size={14} />Restore</button> }))} />
      </section>}
    </div>
    <FormDialog open={Boolean(form)} title={form?.id ? `Rename ${athletes.byId(form.id)?.name ?? 'athlete'}` : 'New athlete'} submitLabel={form?.id ? 'Save name' : 'Add athlete'} disabled={!name || saving} onSubmit={() => void save()} onClose={() => setForm(undefined)}>
      {form && <div className={styles.form}>
        <label className={settings.field}>Name<input value={form.name} maxLength={ATHLETE_NAME_MAX} autoComplete="off" onChange={event => setForm({ ...form, name: event.target.value })} /></label>
        {!form.id && <div className={settings.field}><span id="new-athlete-loads">Loads shown for</span><div className={shared.segmented} data-two role="radiogroup" aria-labelledby="new-athlete-loads">{LOADS.map(([sex, label]) => <label key={sex} data-checked={form.loads === sex}><input type="radio" name="new-athlete-loads" value={sex} checked={form.loads === sex} onChange={() => setForm({ ...form, loads: sex })} />{label}</label>)}</div></div>}
      </div>}
    </FormDialog>
    <ConfirmDialog open={Boolean(removing)} title={`Remove ${removing?.name ?? ''}?`} confirmLabel="Remove" cancelLabel="Keep" onConfirm={() => { if (removing) void athletes.apply({ type: 'archive', id: removing.id }); setRemoving(undefined); }} onClose={() => setRemoving(undefined)}>
      <p>{removing?.name} leaves every picker. The sessions they trained in keep their name, and what was set for them is kept: restore them here any time.</p>
    </ConfirmDialog>
  </div>;
}
