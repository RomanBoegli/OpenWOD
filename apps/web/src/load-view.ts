import { useMemo } from 'react';
import type { Catalogue } from '../../../packages/domain/src/catalogue';
import type { LoadContext, LoadUnit, Sex } from '../../../packages/domain/src/prescription';
import type { LoadLevel, Prescription } from '../../../packages/domain/src/schema';
import type { SessionAthletes } from '../../../packages/engine/src/records';
import { athleteKey, currentMax, levelKeyOf, levelOf } from '../../../packages/household/src/athlete-loads';
import type { AthleteData } from './data/use-athletes';
import type { Role } from './lineup';

/**
 * How a load is drawn for the athlete on a lane (LIB-11, UI-36): in the display unit, with the amount that is theirs,
 * at the level they chose for the movement, and with their one-rep max where the load is a percentage. One closure
 * answers it for every place a load shows (the stations, a block's list, the game plan, the workout's page, the
 * remote), so they never disagree.
 */
export interface LoadView extends LoadContext {
  /** Remembers a level for this movement and this athlete. Absent where nobody is on the lane: there is nobody to remember it for. */
  onLevel?: (level: LoadLevel) => void;
}
export type LoadOf = (role: Role, prescription: Pick<Prescription, 'movement' | 'name'>) => LoadView;

interface Options {
  /** Who is on the lanes: the device's lineup before Start, the session's own afterwards. */
  who: SessionAthletes | undefined;
  athletes: Pick<AthleteData, 'byId' | 'apply'>;
  catalogue: Catalogue;
  unit: LoadUnit;
  pair: boolean;
  /** Whose amount each lane shows in a pair workout: the athlete's where one is picked, the settings' otherwise (lineup.ts laneLook). */
  loadsFor: Record<Role, Sex>;
}

export function loadOfFor({ who, athletes, catalogue, unit, pair, loadsFor }: Options): LoadOf {
  return (role, prescription) => {
    const athlete = athletes.byId(who?.[role]?.id);
    // A pair lane shows its athlete's amount. A solo station shows both, the women's in brackets, until lane A has an athlete.
    const sex = pair ? loadsFor[role] : athlete?.loads;
    if (!athlete) return { unit, ...(sex ? { sex } : {}) };
    const level = levelOf(athlete, prescription, catalogue);
    const maxKg = currentMax(athlete, prescription, catalogue)?.kg;
    const record = catalogue.resolve(prescription);
    const onLevel = athlete.archivedAt ? undefined : (chosen: LoadLevel) => {
      void athletes.apply({ type: 'setLevel', id: athlete.id, key: levelKeyOf(athlete, prescription, catalogue) ?? athleteKey(prescription, catalogue), ...(record ? { movement: record.id } : {}), name: record?.name ?? prescription.name, level: chosen });
    };
    return { unit, sex, ...(level ? { level } : {}), ...(maxKg !== undefined ? { maxKg } : {}), ...(onLevel ? { onLevel } : {}) };
  };
}

/** The closure for a screen, the same one until something it reads changes: the stage's ruler measures again only then. */
export function useLoadOf({ who, athletes, catalogue, unit, pair, loadsFor }: Options): LoadOf {
  const [a, b, sexA, sexB] = [who?.A?.id, who?.B?.id, loadsFor.A, loadsFor.B];
  const { byId, apply } = athletes;
  return useMemo(() => loadOfFor({ who: a || b ? { ...(a ? { A: { id: a, name: '' } } : {}), ...(b ? { B: { id: b, name: '' } } : {}) } : undefined, athletes: { byId, apply }, catalogue, unit, pair, loadsFor: { A: sexA, B: sexB } }), [a, b, sexA, sexB, byId, apply, catalogue, unit, pair]);
}
