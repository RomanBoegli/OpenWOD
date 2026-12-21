import { describe, expect, it } from 'vitest';
import { bundledWorkout } from '../../packages/domain/src/bundled';
import { csvCell, csvDuration, localStamp, sessionsCsv } from '../../packages/household/src/csv';
import { playedSession } from './helpers/session';

const utc = (iso: string) => iso.slice(0, 16).replace('T', ' ');
const fran = playedSession('s1', bundledWorkout('fran'));

describe('the logbook as CSV (DAT-17)', () => {
  it('writes a header and one row per session: date, workout, both athletes, outcome, active time and score', () => {
    const cindy = { ...playedSession('s2', bundledWorkout('cindy')), outcome: 'capped' as const, activeMs: 20 * 60_000, results: [{ sectionId: 'amrap', format: 'amrap' as const, outcome: 'capped' as const, sectionMs: 20 * 60_000, counter: { rounds: 14, reps: 5 }, unacknowledged: [] }] };
    const text = sessionsCsv([
      { ...fran, finishedAt: '2026-12-01T18:05:59.000Z', athletes: { A: { id: 'a1', name: 'Anna' }, B: { id: 'b1', name: 'Ben' } } },
      { ...cindy, finishedAt: '2026-12-02T07:00:00.000Z', athletes: { A: { id: 'a1', name: 'Anna' } } },
      { ...fran, finishedAt: '2026-12-03T07:00:00.000Z', outcome: 'aborted', completion: .42, activeMs: 3_725_000 },
    ], { when: utc });
    const lines = text.split('\r\n');
    expect(lines[0]).toBe('"Date","Workout","Athlete A","Athlete B","Outcome","Active time","Score"');
    expect(lines[1]).toBe(`"2026-12-01 18:05","Fran","Anna","Ben","Completed","${csvDuration(fran.activeMs)}",""`);
    expect(lines[2]).toBe('"2026-12-02 07:00","Cindy","Anna","","Capped","0:20:00","14 rounds + 5 reps"');
    expect(lines[3]).toMatch(/^"2026-12-03 07:00","Fran","","","Ended early \(42 %\)","1:02:05","\d\d:\d\d"$/);
    expect(lines).toHaveLength(5);
    expect(lines[4]).toBe('');
    expect(sessionsCsv([])).toBe('"Date","Workout","Athlete A","Athlete B","Outcome","Active time","Score"\r\n');
  });

  it('quotes every cell, doubles a quote, and keeps a comma and a line break inside their cell', () => {
    expect(csvCell('Fran')).toBe('"Fran"');
    expect(csvCell('The "Girls", part 1')).toBe('"The ""Girls"", part 1"');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    const text = sessionsCsv([{ ...fran, title: 'Run, then "Rest"', athletes: { A: { id: 'a1', name: 'Anna, the fast one' } } }], { when: utc });
    expect(text.split('\r\n')[1]).toContain('"Run, then ""Rest""","Anna, the fast one",""');
  });

  it('never hands a spreadsheet a formula: a title or a name that starts like one is written as text', () => {
    for (const start of ['=', '+', '-', '@', '\t', '\r']) expect(csvCell(`${start}SUM(A1:A9)`)).toBe(`"'${start}SUM(A1:A9)"`);
    expect(csvCell('5 - 3 = 2')).toBe('"5 - 3 = 2"');
    const text = sessionsCsv([{ ...fran, title: '=HYPERLINK("http://x","Fran")', athletes: { A: { id: 'a1', name: '@anna' }, B: { id: 'b1', name: '-Ben' } } }], { when: utc });
    expect(text.split('\r\n')[1]).toContain(`"'=HYPERLINK(""http://x"",""Fran"")","'@anna","'-Ben"`);
  });

  it('writes the date in the device’s own time and a duration a spreadsheet reads as one', () => {
    expect(localStamp('2026-12-01T18:05:59.000Z')).toMatch(/^2026-12-0[12] \d\d:\d\d$/);
    expect(localStamp('not a date')).toBe('not a date');
    expect([0, 59_999, 60_000, 3_600_000, 36_061_000].map(csvDuration)).toEqual(['0:00:00', '0:00:59', '0:01:00', '1:00:00', '10:01:01']);
  });
});
