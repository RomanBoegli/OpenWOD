import { describe, expect, it } from 'vitest';
import { parseRoute, playHref, workoutHref, athleteHref } from '../../apps/web/src/router';

describe('router', () => {
  it('opens the library for an empty hash and the not-found page for an unknown one', () => {
    for (const hash of ['', '#', '#/']) expect(parseRoute(hash)).toEqual({ name: 'library' });
    for (const hash of ['#/nowhere', '#/wod', '#/wod/fran/delete']) expect(parseRoute(hash)).toEqual({ name: 'notFound' });
    // The athletes of the household, and a page for each of them (UI-37).
    expect(parseRoute('#/athletes')).toEqual({ name: 'athletes' });
    expect(parseRoute('#/athletes/')).toEqual({ name: 'athletes' });
    expect(parseRoute('#/athletes/3f2a-b1')).toEqual({ name: 'athlete', id: '3f2a-b1' });
    expect(parseRoute(athleteHref('a b/c'))).toEqual({ name: 'athlete', id: 'a b/c' });
    expect(parseRoute('#/athletes/a1/more')).toEqual({ name: 'notFound' });
    expect(parseRoute('#/wod/fran/play')).toEqual({ name: 'play', id: 'fran' });
    expect(parseRoute('#/wod/fran/copy')).toEqual({ name: 'copy', id: 'fran' });
  });

  it('opens the Logbook under Settings for #/history and keeps the snapshot replay (UI-22)', () => {
    for (const hash of ['#/history', '#/history/', '#/settings/logbook']) expect(parseRoute(hash)).toEqual({ name: 'settings', section: 'logbook' });
    expect(parseRoute('#/history/s-1/play')).toEqual({ name: 'historyPlay', id: 's-1' });
  });

  it('gives the quick timer a page and a player of its own, also for links made from its session (LIB-09)', () => {
    for (const hash of ['#/timer', '#/timer/', '#/wod/quick-timer', '#/wod/quick-timer/edit', '#/wod/quick-timer/copy']) expect(parseRoute(hash)).toEqual({ name: 'timer' });
    for (const hash of ['#/timer/play', '#/wod/quick-timer/play']) expect(parseRoute(hash)).toEqual({ name: 'play', id: 'quick-timer' });
    expect(workoutHref('quick-timer')).toBe('#/timer');
    expect(playHref('quick-timer')).toBe('#/timer/play');
    expect(parseRoute(playHref('fran'))).toEqual({ name: 'play', id: 'fran' });
    expect(parseRoute('#/timer/edit')).toEqual({ name: 'notFound' });
  });
});
