import { sessionScore } from '../../engine/src/records';
import type { SessionListItem } from './types';

/**
 * The logbook as a table for a spreadsheet (DAT-17): one row per session with its date, workout, who trained on each
 * lane, outcome, active time and score. Pure text in, text out: the same function serves the household server and the
 * library in the browser, fed by the session list either of them pages through.
 */
export const CSV_COLUMNS = ['Date', 'Workout', 'Athlete A', 'Athlete B', 'Outcome', 'Active time', 'Score'] as const;
type Row = Pick<SessionListItem, 'title' | 'finishedAt' | 'outcome' | 'completion' | 'activeMs' | 'results' | 'athletes'>;

const two = (value: number) => String(value).padStart(2, '0');
/** The device's own date and time, as a spreadsheet reads them: 2026-12-21 18:05. */
export const localStamp = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
};
/** Hours, minutes and seconds, which a spreadsheet takes for a duration: 0:12:34. Minutes and seconds alone it would read as a time of day. */
export const csvDuration = (ms: number): string => { const seconds = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`; };
const outcomeText = (session: Pick<Row, 'outcome' | 'completion'>): string => session.outcome === 'completed' ? 'Completed' : session.outcome === 'capped' ? 'Capped' : `Ended early (${Math.round(session.completion * 100)} %)`;

/**
 * One cell: always quoted, a quote doubled. A cell that starts with =, +, - or @ (or a tab or a return, which some
 * programs skip before one) would be run as a formula by a spreadsheet, whoever typed it as a workout title or a name:
 * it gets an apostrophe in front, which a spreadsheet shows as text.
 */
export function csvCell(value: string): string {
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${text.replace(/"/g, '""')}"`;
}

/** The whole table, header first, rows in the order given, lines ended as RFC 4180 asks. `when` writes the date (the device's time by default). */
export function sessionsCsv(sessions: readonly Row[], { when = localStamp }: { when?: (iso: string) => string } = {}): string {
  const rows = sessions.map(session => [when(session.finishedAt), session.title, session.athletes?.A?.name ?? '', session.athletes?.B?.name ?? '', outcomeText(session), csvDuration(session.activeMs), sessionScore(session)]);
  return [[...CSV_COLUMNS], ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
