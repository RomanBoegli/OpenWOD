import { describe, expect, it } from 'vitest';
import { convertLoad, levelsText, loadAmount, loadText, loadViewText, maxAmount, nearestLevel, percentOfMax, prescriptionText, resolveLoad, roundLoad, shownLoad, toKg } from '../../packages/domain/src/prescription';
import { compileWorkout } from '../../packages/domain/src/compiler';
import { bundledWorkout } from '../../packages/domain/src/bundled';
import { validateDraft, workoutToBuilder } from '../../packages/domain/src/builder';

const randy = { light: { value: 15, women: 12, unit: 'kg' as const }, medium: { value: 25, women: 19, unit: 'kg' as const }, heavy: { value: 34, women: 25, unit: 'kg' as const } };

describe('a load for one athlete: their level and their one-rep max (LIB-11)', () => {
  const percents = { light: { value: 60, unit: 'percent' as const }, heavy: { value: 80, unit: 'percent' as const } };

  it('rounds to a plate-friendly number in a unit, which converting does only when the unit changes', () => {
    expect([9.3, 9.74, 10.4, 61.25, 61.5].map(amount => roundLoad(amount, 'kg'))).toEqual([9.5, 9.5, 10, 61, 62]);
    expect([9.4, 19.6, 22, 23, 137.8].map(amount => roundLoad(amount, 'lb'))).toEqual([9, 20, 20, 25, 140]);
    // A load written in the unit it is shown in stays as written, odd as it may be.
    expect(convertLoad(61.25, 'kg', 'kg')).toBe(61.25);
    expect(convertLoad(137, 'lb', 'lb')).toBe(137);
  });

  it('works a percentage of a max out to a weight the plates make', () => {
    expect(percentOfMax(87.5, 70, 'kg')).toBe(62.5);
    expect(percentOfMax(100, 73, 'kg')).toBe(72.5);
    expect(percentOfMax(100, 74, 'kg')).toBe(75);
    expect(percentOfMax(20, 60, 'kg')).toBe(12);
    expect(percentOfMax(12, 60, 'kg')).toBe(7);
    expect(percentOfMax(100, 70, 'lb')).toBe(155);
    expect(percentOfMax(100, 100, 'lb')).toBe(220);
    // A max is kept in kilograms and shown as close as a scale weighs.
    expect(maxAmount(102.058, 'lb')).toBe(225);
    expect(maxAmount(61.24, 'kg')).toBe(61);
    expect(maxAmount(toKg(227, 'lb'), 'lb')).toBe(227);
    expect(toKg(62.5, 'kg')).toBe(62.5);
  });

  it('takes the level the athlete chose, or the nearest the load has, the lighter of two', () => {
    expect(nearestLevel(randy, 'heavy')).toBe('heavy');
    expect(nearestLevel({ light: randy.light, heavy: randy.heavy }, 'medium')).toBe('light');
    expect(nearestLevel({ medium: randy.medium, heavy: randy.heavy }, 'light')).toBe('medium');
    expect(nearestLevel({ light: randy.light }, 'heavy')).toBe('light');
    expect(nearestLevel({}, 'heavy')).toBeUndefined();
  });

  it('resolves a load to one amount: a single value, the chosen level, a percentage as a weight', () => {
    expect(resolveLoad(undefined)).toBeUndefined();
    expect(resolveLoad(randy)).toBeUndefined();
    expect(resolveLoad(randy, { level: 'heavy' })).toEqual({ amount: '34 (25)', unit: 'kg', level: 'heavy' });
    expect(resolveLoad(randy, { level: 'heavy', sex: 'women', unit: 'lb' })).toEqual({ amount: '55', unit: 'lb', level: 'heavy' });
    expect(resolveLoad({ light: randy.light, heavy: randy.heavy }, { level: 'medium', sex: 'men' })).toEqual({ amount: '15', unit: 'kg', level: 'light' });
    expect(resolveLoad({ value: 43, women: 29, unit: 'kg' }, { level: 'heavy', sex: 'women' })).toEqual({ amount: '29', unit: 'kg' });
    // A percentage stays one until the athlete has a max for the movement.
    expect(resolveLoad({ value: 70, unit: 'percent' }, { unit: 'kg' })).toEqual({ amount: '70', unit: 'percent' });
    expect(resolveLoad({ value: 70, unit: 'percent' }, { unit: 'kg', maxKg: 87.5 })).toEqual({ amount: '62.5', unit: 'kg', percent: 70 });
    expect(resolveLoad({ value: 70, unit: 'percent' }, { unit: 'lb', maxKg: 100 })).toEqual({ amount: '155', unit: 'lb', percent: 70 });
    expect(resolveLoad({ value: 70, unit: 'percent' }, { maxKg: 0 })).toEqual({ amount: '70', unit: 'percent' });
    expect(resolveLoad(percents, { level: 'heavy', maxKg: 100 })).toEqual({ amount: '80', unit: 'kg', percent: 80, level: 'heavy' });
    // A max changes nothing about a load that is a weight already.
    expect(shownLoad(randy.heavy, { maxKg: 100, sex: 'men' })).toEqual({ amount: '34', unit: 'kg' });
  });

  it('says a load in words for one athlete, and as before where nothing is chosen', () => {
    expect(loadViewText(randy, { level: 'heavy', sex: 'women' })).toBe('H 25 kg');
    expect(loadViewText(randy, { sex: 'women' })).toBe(levelsText(randy, { sex: 'women' }));
    expect(loadViewText(randy)).toBe('L 15 (12) · M 25 (19) · H 34 (25) kg');
    expect(loadViewText({ value: 70, unit: 'percent' })).toBe('70 % 1RM');
    expect(loadViewText({ value: 70, unit: 'percent' }, { maxKg: 100 })).toBe('70 kg (70 %)');
    expect(loadViewText(percents)).toBe('L 60 · H 80 % 1RM');
    expect(loadViewText(percents, { maxKg: 100 })).toBe('L 60 kg (60 %) · H 80 kg (80 %)');
    expect(loadViewText(percents, { maxKg: 100, level: 'light' })).toBe('L 60 kg (60 %)');
    expect(loadViewText(undefined, { level: 'heavy' })).toBe('');
  });
});

describe('loads with a women’s amount and a display unit', () => {
  it('converts kg and lb to plate-friendly numbers so a published Rx reappears', () => {
    expect(convertLoad(34, 'kg', 'lb')).toBe(75);
    expect(convertLoad(43, 'kg', 'lb')).toBe(95);
    expect(convertLoad(25, 'kg', 'lb')).toBe(55);
    expect(convertLoad(75, 'lb', 'kg')).toBe(34);
    expect(convertLoad(4, 'kg', 'lb')).toBe(9);
    expect(convertLoad(29, 'kg', 'lb')).toBe(65);
    expect(convertLoad(30, 'kg', 'lb')).toBe(65);
    expect(convertLoad(10, 'lb', 'kg')).toBe(4.5);
    expect(convertLoad(20, 'kg', 'kg')).toBe(20);
  });

  it('shows the men’s amount with the women’s in brackets, or one athlete’s amount only', () => {
    expect(loadAmount(randy.heavy)).toBe('34 (25)');
    expect(loadAmount(randy.heavy, { sex: 'men' })).toBe('34');
    expect(loadAmount(randy.heavy, { sex: 'women' })).toBe('25');
    expect(loadAmount({ value: 24, unit: 'kg' }, { sex: 'women' })).toBe('24');
    expect(loadText(randy.heavy, { unit: 'lb' })).toBe('75 (55) lb');
    expect(loadText({ value: 70, unit: 'percent' }, { unit: 'lb', sex: 'women' })).toBe('70 % 1RM');
    expect(loadText(undefined)).toBe('');
  });

  it('writes every level on one line with the unit once', () => {
    expect(levelsText(randy)).toBe('L 15 (12) · M 25 (19) · H 34 (25) kg');
    expect(levelsText(randy, { unit: 'lb', sex: 'women' })).toBe('L 25 · M 40 · H 55 lb');
    expect(levelsText({ light: { value: 65, unit: 'percent' }, heavy: { value: 85, unit: 'percent' } })).toBe('L 65 · H 85 % 1RM');
    // Levels written in different units each name their own.
    expect(levelsText({ light: { value: 60, unit: 'percent' }, heavy: { value: 100, unit: 'kg' } })).toBe('L 60 % 1RM · H 100 kg');
    expect(prescriptionText({ name: 'Power Snatches', reps: 75, load: randy })).toBe('75 reps · L 15 (12) · M 25 (19) · H 34 (25) kg');
    expect(prescriptionText({ name: 'Run', notes: 'Easy' })).toBe('Easy');
  });

  it('rejects a women’s amount on a percentage in the compiler and the editor', () => {
    const workout = structuredClone(bundledWorkout('back-squat-5x5'));
    const body = workout.sections[0].body;
    if (body.type !== 'repeat' || body.body.type !== 'task') throw new Error('Unexpected fixture shape.');
    const load = body.body.assignments.A.load;
    if (!load || 'value' in load || !load.medium) throw new Error('Unexpected fixture load.');
    load.medium.women = 50;
    expect(() => compileWorkout(workout)).toThrow(/takes no women’s value/);
    const draft = workoutToBuilder(workout)!;
    expect(validateDraft(draft).map(issue => issue.message).join(' ')).toMatch(/takes no women’s value/);
  });
});
