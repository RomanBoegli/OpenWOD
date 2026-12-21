import { useCallback, useEffect, useState } from 'react';
import { PASSWORD_MIN, PERMISSIONS, normaliseUsername } from '../../../../packages/household/src/types';
import { ATHLETE_NAME_MAX } from '../../../../packages/household/src/athletes';
import { checkLogin, members, useAuth, type Member, type Permission } from '../data/auth';
import type { AthleteData } from '../data/use-athletes';
import { newId } from '../ids';
import { NetworkError } from '../data/client';
import { ConfirmDialog } from '../ConfirmDialog';
import { Icon } from '../Icon';
import { Switch } from '../Switch';
import { Badge, MasterList } from './MasterList';
import { FormDialog } from './FormDialog';
import styles from '../Settings.module.css';
import shared from '../App.module.css';
import { plural } from './shared';

/** What the admin switches per member, as the form and the list name it. */
export const PERMISSION_LABELS: Record<Permission, { label: string; hint: string }> = {
  library: { label: 'Edit the library', hint: 'Workouts, imports, collections, movements, equipment and authors.' },
  logbook: { label: 'Fix the logbook', hint: 'Correct a score and delete a session.' },
  settings: { label: 'Household settings', hint: 'Without it, the settings this member changes stay on their own device.' },
  backup: { label: 'Download backups', hint: 'The backup and the export of all data.' },
};

/** Who the member trains as (LIB-10): a new athlete of their name, one that exists (its id), or nobody. */
const NEW_ATHLETE = 'new', NOBODY = 'none';
/** `newAthleteId` is made once per form, so a form sent twice (the first answer was lost) adds one athlete, not two. */
type MemberForm = { id?: string; bootstrap: boolean; name: string; username: string; password: string; admin: boolean; permissions: Permission[]; trainsAs: string; newAthleteId: string };
const emptyForm = (): MemberForm => ({ bootstrap: false, name: '', username: '', password: '', admin: false, permissions: [...PERMISSIONS], trainsAs: NEW_ATHLETE, newAthleteId: newId() });
const toForm = (member: Member): MemberForm => ({ id: member.id, bootstrap: member.bootstrap, name: member.name, username: member.username, password: '', admin: member.admin, permissions: [...member.permissions], trainsAs: member.athleteId ?? NOBODY, newAthleteId: newId() });
const words = (error: unknown) => error instanceof NetworkError ? 'The household server cannot be reached. Try again when it is back.' : error instanceof Error ? error.message : String(error);
const lastUse = (stamp?: string) => stamp ? new Date(stamp).toLocaleDateString([], { dateStyle: 'medium' }) : 'Never';

/**
 * The members of the household (UI-35), an admin's section: who signs in, and what each may do. The admin the stack
 * variables name is listed with them and keeps its username and password from there.
 */
export function MemberSettings({ athletes, onChanged }: { athletes: AthleteData; /** Reads the household again: a link shows on the athletes. */ onChanged: () => Promise<void> }) {
  const { account } = useAuth();
  const [list, setList] = useState<Member[]>();
  const [error, setError] = useState('');
  const [form, setForm] = useState<MemberForm>();
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<Member>();
  const [ending, setEnding] = useState<Member>();
  const load = useCallback(async () => { try { setList(await members.list()); setError(''); } catch (failure) { setError(words(failure)); } }, []);
  useEffect(() => { void load(); }, [load]);

  const username = form ? normaliseUsername(form.username) : undefined;
  const passwordFits = form ? (form.id && !form.password ? true : form.password.length >= PASSWORD_MIN) : false;
  const valid = Boolean(form && form.name.trim() && (form.bootstrap || (username && passwordFits)));
  const save = async () => {
    if (!form || !valid || saving) return;
    setSaving(true);
    setFormError('');
    try {
      const rights = { admin: form.admin, permissions: form.permissions };
      // The athlete comes first, under the form's own id: the member is then linked to somebody who is there.
      let athleteId: string | null = form.trainsAs === NOBODY ? null : form.trainsAs;
      if (form.trainsAs === NEW_ATHLETE) {
        athleteId = await athletes.create(form.name.trim().slice(0, ATHLETE_NAME_MAX), 'men', form.newAthleteId) ?? null;
        if (!athleteId) throw new Error('The athlete could not be added, so the member was not saved.');
      }
      const before = form.id ? list?.find(item => item.id === form.id)?.athleteId ?? null : undefined;
      const link = athleteId === before ? {} : { athleteId };
      if (form.bootstrap && form.id) await members.change(form.id, { name: form.name.trim(), ...link });
      else if (form.id) await members.change(form.id, { name: form.name.trim(), username, ...rights, ...link, ...(form.password ? { password: form.password } : {}) });
      else await members.create({ name: form.name.trim(), username: username!, password: form.password, ...rights, athleteId });
      // This device trains as its own account's athlete: it hears of a new link at once.
      if (form.id === account?.id) void checkLogin();
      setForm(undefined);
      await load();
      void onChanged();
    } catch (failure) { setFormError(words(failure)); } finally { setSaving(false); }
  };
  const act = async (action: () => Promise<unknown>) => { try { await action(); } catch (failure) { setError(words(failure)); } await load(); void onChanged(); };
  /** The athletes a member can be linked to: the ones nobody else trains as. */
  const free = athletes.active.filter(athlete => { const holder = athletes.links[athlete.id]?.accountId; return !holder || holder === form?.id; });
  const role = (member: Member) => member.admin ? <Badge tone="accent">Admin</Badge> : member.permissions.length === PERMISSIONS.length ? 'Everything but restore and members' : member.permissions.length ? member.permissions.map(permission => PERMISSION_LABELS[permission].label).join(', ') : 'Trains and reads';

  return <>
    <section className={styles.card} aria-labelledby="members-title">
      <div className={styles.cardHeading}><h2 id="members-title">Members</h2><span className={styles.hint}>{list ? plural(list.length, 'member') : ''}</span></div>
      <p className={styles.hint}>Everyone who signs in to this household. Every member trains, logs sessions, uses the remote and reads everything. The switches decide what else a member may do. Restoring a backup and this page are an admin’s alone.</p>
      {error && <p className={shared.notice} role="alert">{error}</p>}
      <div className={styles.listTop}><span /><button type="button" className={shared.primaryButton} onClick={() => { setFormError(''); setForm(emptyForm()); }}><Icon name="plus" size={16} />New member</button></div>
      <MasterList label="Members" actionsWidth="236px" empty={list ? 'No members yet.' : 'Loading…'}
        columns={[{ key: 'name', caption: 'Member' }, { key: 'role', caption: 'May', width: 'minmax(0, 1fr)' }, { key: 'devices', caption: 'Devices', width: '84px', align: 'center' }]}
        rows={(list ?? []).map(member => ({
          id: member.id,
          cells: {
            name: <><strong>{member.name}</strong>{member.id === account?.id && <Badge>you</Badge>}<small>{member.username}{member.bootstrap ? ' · set by the stack variables' : ''}{athletes.byId(member.athleteId) ? ` · trains as ${athletes.byId(member.athleteId)!.name}` : ''}</small></>,
            role: role(member),
            devices: <span title={`Last used: ${lastUse(member.lastUsedAt)}`}>{member.signIns}</span>,
          },
          actions: <>
            <button type="button" className={shared.quietButton} aria-label={`Edit ${member.name}`} onClick={() => { setFormError(''); setForm(toForm(member)); }}><Icon name="edit" size={14} />Edit</button>
            {member.signIns > 0 && member.id !== account?.id && <button type="button" className={shared.quietButton} aria-label={`Sign ${member.name} out everywhere`} title="Sign out on every device" onClick={() => setEnding(member)}><Icon name="back" size={14} /></button>}
            {!member.bootstrap && member.id !== account?.id && <button type="button" className={shared.quietButton} aria-label={`Remove ${member.name}`} onClick={() => setRemoving(member)}><Icon name="trash" size={14} /></button>}
          </>,
        }))} />
    </section>
    <FormDialog open={Boolean(form)} wide title={form?.id ? `Edit ${list?.find(item => item.id === form.id)?.name ?? 'member'}` : 'New member'} submitLabel={form?.id ? 'Save member' : 'Add member'} disabled={!valid || saving} onSubmit={() => void save()} onClose={() => setForm(undefined)}>
      {form && <>
        <div className={styles.formGrid}>
          <label className={styles.field}>Name<input value={form.name} maxLength={60} autoComplete="off" onChange={event => setForm({ ...form, name: event.target.value })} /></label>
          {!form.bootstrap && <label className={styles.field}>Username<input value={form.username} maxLength={64} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={event => setForm({ ...form, username: event.target.value })} /></label>}
          {!form.bootstrap && <label className={`${styles.field} ${styles.wide}`}>{form.id ? 'New password' : 'Password'}<input type="password" value={form.password} maxLength={200} autoComplete="new-password" placeholder={form.id ? 'Leave empty to keep the current one' : `At least ${PASSWORD_MIN} characters`} onChange={event => setForm({ ...form, password: event.target.value })} /></label>}
          <label className={`${styles.field} ${styles.wide}`}>Trains as<select value={form.trainsAs} onChange={event => setForm({ ...form, trainsAs: event.target.value })}>
            <option value={NEW_ATHLETE}>{form.name.trim() ? `A new athlete named ${form.name.trim().slice(0, ATHLETE_NAME_MAX)}` : 'A new athlete of this name'}</option>
            {free.map(athlete => <option key={athlete.id} value={athlete.id}>{athlete.name}</option>)}
            {/* The athlete the member is linked to stays a choice when they were removed since, so the form shows what is stored. */}
            {athletes.byId(form.trainsAs) && !free.some(athlete => athlete.id === form.trainsAs) && <option value={form.trainsAs}>{athletes.byId(form.trainsAs)!.name} (removed)</option>}
            <option value={NOBODY}>Nobody</option>
          </select></label>
        </div>
        {form.bootstrap ? <p className={shared.fieldNote}>This admin’s username and password are ADMIN_USERNAME and ADMIN_PASSWORD in the stack. Change them there and redeploy.</p> : <>
          {form.username && !username && <p className={shared.fieldNote}>A username has up to 64 characters from a–z, 0–9, dot, underscore, @ and hyphen.</p>}
          {form.id && form.password && <p className={shared.fieldNote}>A new password signs this member out on every device.</p>}
          {form.id !== account?.id && <Switch checked={form.admin} onChange={admin => setForm({ ...form, admin })} label="Admin" hint="May do everything, restore a backup and manage the members." />}
          {!form.admin && PERMISSIONS.map(permission => <Switch key={permission} checked={form.permissions.includes(permission)} onChange={on => setForm({ ...form, permissions: PERMISSIONS.filter(item => item === permission ? on : form.permissions.includes(item)) })} label={PERMISSION_LABELS[permission].label} hint={PERMISSION_LABELS[permission].hint} />)}
        </>}
        {formError && <p className={shared.notice} role="alert">{formError}</p>}
      </>}
    </FormDialog>
    <ConfirmDialog open={Boolean(removing)} title={`Remove ${removing?.name ?? ''}?`} confirmLabel="Remove" cancelLabel="Keep" onConfirm={async () => { if (removing) await act(() => members.remove(removing.id)); setRemoving(undefined); }} onClose={() => setRemoving(undefined)}>
      <p>{removing?.name} can no longer sign in and is signed out on every device. What they logged stays in the logbook.</p>
    </ConfirmDialog>
    <ConfirmDialog open={Boolean(ending)} title={`Sign ${ending?.name ?? ''} out everywhere?`} confirmLabel="Sign out" onConfirm={async () => { if (ending) await act(() => members.signOut(ending.id)); setEnding(undefined); }} onClose={() => setEnding(undefined)}>
      <p>{plural(ending?.signIns ?? 0, 'device')} of {ending?.name} {ending?.signIns === 1 ? 'asks' : 'ask'} for the password again. A session running on one keeps running.</p>
    </ConfirmDialog>
  </>;
}
