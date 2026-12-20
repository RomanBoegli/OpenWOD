import { afterEach, expect, it, vi } from 'vitest';
import { CUE_NAMES, hornSpan, pickDefaultVoice, sortVoices, WorkoutAudio } from '../../apps/web/src/audio';
import { WorkoutEngine } from '../../packages/engine/src';
import { compileWorkout } from '../../packages/domain/src/compiler';
import { bundledWorkout, bundledWorkouts } from '../../packages/domain/src/bundled';
import { Catalogue } from '../../packages/domain/src/catalogue';
import { collectPrescriptions } from '../../packages/domain/src/library';
import { seedMovements } from '../../packages/domain/src/movements';
import { readFileSync } from 'node:fs';
import type { Workout } from '../../packages/domain/src';
import { DEFAULT_QUICK_TIMER, quickTimerWorkout } from '../../packages/domain/src/quick-timer';
const partnerCircuit = bundledWorkout('partner-circuit');
const partnerEmom16 = bundledWorkout('partner-emom-16');
const partnerSprints = bundledWorkout('you-go-i-go-sprints');
const runSledRun = bundledWorkout('run-sled-run');

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

interface Source { at?: number; stopAt?: number; cancelled: boolean; kind: 'beep' | 'clip'; clip?: string; frequency?: number; wave?: string }

/** `horn` serves both recorded horns: true as recordings that decode, 'undecodable' as files no decoder accepts, false not at all. */
function setup({ clips = false, horn = false as boolean | 'undecodable', workout = partnerCircuit as Workout, started = 10_000 } = {}) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const sources: Source[] = [];
  const spoken: string[] = [];
  /** The tone of every horn recording asked for, in order. */
  const fetchedHorns: string[] = [];
  class FakeContext {
    state = 'running'; currentTime = 100; destination = {}; onstatechange?: () => void;
    async resume() { this.state = 'running'; }
    private source(kind: Source['kind']) {
      const record: Source = { at: undefined, cancelled: false, kind };
      sources.push(record);
      return { frequency: { value: 0 }, buffer: undefined as unknown, connect: (target: unknown) => target, disconnect: () => {}, start: (at: number) => { record.at = at; record.clip = (this as unknown as { lastBuffer?: string }).lastBuffer; }, stop: (at?: number) => { if (at === undefined) record.cancelled = true; else record.stopAt = Math.round((at - record.at!) * 100) / 100 + record.at!; }, onended: undefined, set bufferName(name: string) { record.clip = name; } };
    }
    createOscillator() {
      const node = this.source('beep') as ReturnType<FakeContext['source']> & { type?: string };
      const record = sources[sources.length - 1], start = node.start;
      node.start = at => { start(at); record.frequency = node.frequency.value; record.wave = node.type; };
      return node;
    }
    createBufferSource() {
      const record: Source = { at: undefined, cancelled: false, kind: 'clip' };
      sources.push(record);
      return { buffer: undefined as { name: string } | undefined, connect: (target: unknown) => target, disconnect: () => {}, start(at: number) { record.at = at; record.clip = this.buffer?.name; }, stop: (at?: number) => { if (at === undefined) record.cancelled = true; else record.stopAt = at; }, onended: undefined };
    }
    createGain() { return { gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: () => ({ destination: {} }), disconnect() {} }; }
    // Every buffer is 2.2 s long, the truck horn's length, except the ship horn's 2.8 s.
    async decodeAudioData(data: ArrayBuffer) { const name = new TextDecoder().decode(data); if (name === 'noise') throw new Error('undecodable'); return { name, duration: name === 'ship' ? 2.8 : 2.2 }; }
  }
  const context = new FakeContext();
  vi.stubGlobal('AudioContext', function () { return context; });
  vi.stubGlobal('window', { speechSynthesis: { cancel() {}, getVoices: () => [], speak: (utterance: { text: string }) => spoken.push(utterance.text) } });
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
  // A horn's buffer is named after its tone: 'horn' for the truck horn, 'ship' for the ship horn.
  const hornOf = (url: string) => url.includes('truck-horn') ? 'horn' : url.includes('ship-horn') ? 'ship' : url.includes('dj-airhorn') ? 'party' : undefined;
  vi.stubGlobal('fetch', async (url: string) => { const tone = hornOf(url); if (tone) fetchedHorns.push(tone); return tone ? (horn ? { ok: true, arrayBuffer: async () => new TextEncoder().encode(horn === true ? tone : 'noise').buffer } : { ok: false }) : !clips ? { ok: false } : url.endsWith('packs.json') ? { ok: true, json: async () => [{ id: 'british', label: 'British male (Alan)', names: 190 }, { id: 'american', label: 'American female (Amy)' }] } : url.includes('/british/') ? { ok: true, arrayBuffer: async () => new TextEncoder().encode(url.replace(/^.*\/(.*)\.mp3$/, '$1')).buffer } : { ok: false }; });
  let now = 0;
  const engine = new WorkoutEngine(compileWorkout(workout), () => now, 'audio-test');
  engine.command({ id: 'play', type: 'play', occurrenceId: 'ready' });
  now = started; engine.tick();
  let n = 0;
  const command = (type: Parameters<WorkoutEngine['command']>[0]['type'], extra: Partial<Parameters<WorkoutEngine['command']>[0]> = {}) => engine.command({ id: `c${++n}`, occurrenceId: engine.occurrenceId, type, ...extra });
  return { audio: new WorkoutAudio(), sources, spoken, fetchedHorns, context, engine, command, advance(ms: number) { now += ms; engine.tick(); } };
}

it('schedules future cues on the audio clock and cancels/rebases them after pause and resume', async () => {
  const { audio, sources, context, engine, advance } = setup();
  await audio.unlock(); await audio.preload(); sources.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(sources.map(source => source.at)).toEqual([137, 138, 139, 140]);
  expect(sources.every(source => source.kind === 'beep')).toBe(true);
  advance(17_000);
  engine.command({ id: 'pause', type: 'pause', occurrenceId: engine.occurrenceId });
  audio.update(engine.project(), engine.readClocks());
  expect(sources.every(source => source.cancelled)).toBe(true);
  sources.length = 0; context.currentTime = 500;
  engine.command({ id: 'resume', type: 'resume', occurrenceId: engine.occurrenceId });
  audio.update(engine.project(), engine.readClocks());
  expect(sources.map(source => source.at)).toEqual([520, 521, 522, 523]);
});

it('drops stale countdowns instead of speaking a burst after a delayed observation', async () => {
  const { audio, spoken, engine, advance } = setup();
  await audio.unlock(); audio.update(engine.project(), engine.readClocks()); spoken.length = 0;
  advance(38_500);
  audio.update(engine.project(), engine.readClocks());
  audio.update(engine.project(), engine.readClocks());
  expect(spoken).toEqual(['2']);
});

it('beeps on every countdown second and boundary, lets the recorded word follow each beep, and speaks only the assignments', async () => {
  const { audio, sources, spoken, engine, advance } = setup({ clips: true });
  await audio.unlock(); await audio.preload();
  expect(audio.clipsReady).toBe(true);
  sources.length = 0; spoken.length = 0;
  audio.update(engine.project(), engine.readClocks()); // Work slot 1: 40 s left, a 10 s transition follows.
  expect(sources.filter(source => source.kind === 'beep').map(source => source.at)).toEqual([137, 138, 139, 140]);
  expect(sources.filter(source => source.kind === 'clip').map(source => [source.clip, Math.round(source.at! * 100) / 100])).toEqual([['three', 137.1], ['two', 138.1], ['one', 139.1], ['rest', 140.2]]);
  expect(spoken).toEqual([]);
  advance(38_500);
  audio.update(engine.project(), engine.readClocks());
  expect(spoken).toEqual([]); // No late spoken numbers when clips were scheduled ahead.
  advance(1_500); // Transition: next assignment is announced by the rest clip plus spoken names; the boundary clip is "go".
  sources.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(sources.filter(source => source.kind === 'clip').map(source => source.clip)).toEqual(['three', 'two', 'one', 'go', 'rest']);
  vi.runOnlyPendingTimers(); // Device speech waits for the recorded words before it.
  expect(spoken).toEqual(['A, Kettlebell Swings. B, Row.']);
  expect(CUE_NAMES).toHaveLength(18);
  expect(audio.packs.map(pack => pack.id)).toEqual(['british', 'american']);
  audio.cuePack = 'american';
  await audio.preload();
  expect(audio.clipsReady).toBe(false); // The second pack has no clips in this fixture: back to beeps and device speech.
});

it('falls back to beeps and device speech when clips are missing', async () => {
  const { audio, sources, spoken, engine } = setup();
  await audio.unlock(); await audio.preload();
  expect(audio.clipsReady).toBe(false);
  sources.length = 0; spoken.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(sources.every(source => source.kind === 'beep')).toBe(true);
});

it('prefers enhanced voices in the interface language and never a novelty voice', () => {
  const voice = (name: string, lang: string, extra: Partial<SpeechSynthesisVoice> = {}) => ({ name, lang, voiceURI: name, localService: false, default: false, ...extra } as SpeechSynthesisVoice);
  const voices = [voice('Bahh', 'en-US', { default: true }), voice('Anna', 'de-DE', { localService: true }), voice('Daniel', 'en-GB', { localService: true }), voice('Samantha (Enhanced)', 'en-US', { localService: true })];
  expect(pickDefaultVoice(voices)?.name).toBe('Samantha (Enhanced)');
  expect(sortVoices(voices).map(item => item.name)).toEqual(['Samantha (Enhanced)', 'Daniel', 'Anna', 'Bahh']);
  expect(pickDefaultVoice([voice('Bahh', 'en-US')])).toBeUndefined();
});

it('plays the Switch clip on a handoff, confirms a Done with a short beep, and announces manual tasks', async () => {
  const sprints = setup({ clips: true, workout: partnerSprints });
  await sprints.audio.unlock(); await sprints.audio.preload();
  sprints.audio.update(sprints.engine.project(), sprints.engine.readClocks());
  sprints.sources.length = 0; sprints.spoken.length = 0;
  sprints.advance(30_000);
  sprints.command('switch');
  sprints.audio.update(sprints.engine.project(), sprints.engine.readClocks());
  expect(sprints.sources.filter(source => source.kind === 'clip').map(source => source.clip)).toContain('switch');
  // The cap countdown is rescheduled against the cap, not a slot.
  expect(sprints.sources.filter(source => source.kind === 'clip').map(source => source.clip)).toEqual(expect.arrayContaining(['three', 'two', 'one']));

  const emom = setup({ workout: partnerEmom16 });
  await emom.audio.unlock();
  emom.audio.update(emom.engine.project(), emom.engine.readClocks());
  emom.sources.length = 0; emom.spoken.length = 0;
  emom.advance(20_000);
  emom.command('done');
  emom.audio.update(emom.engine.project(), emom.engine.readClocks());
  expect(emom.sources.filter(source => source.kind === 'beep')).toHaveLength(1);
  vi.runOnlyPendingTimers(); // Device speech waits for the recorded words before it.
  expect(emom.spoken).toEqual(['Next. A, Burpees. B, Row.']);

  const manual = setup({ workout: runSledRun });
  await manual.audio.unlock();
  manual.audio.update(manual.engine.project(), manual.engine.readClocks());
  manual.spoken.length = 0; manual.sources.length = 0;
  manual.advance(300_000);
  manual.command('done');
  manual.audio.update(manual.engine.project(), manual.engine.readClocks());
  vi.runOnlyPendingTimers();
  expect(manual.spoken).toEqual(['Go.', 'Sled Push.']);
  expect(manual.sources.map(source => source.kind)).toEqual(['beep']); // The acknowledgement beep; nothing is scheduled for open-ended work.
});

it('announces who does what from recorded name clips when the pack has them, and lets the device voice read the rest', async () => {
  const { audio, sources, spoken, engine, advance } = setup({ clips: true });
  audio.resolveMovement = lane => ({ 'Kettlebell Swings': 'kettlebell-swing', Row: 'row' } as Record<string, string>)[lane.name];
  await audio.unlock(); await audio.preload();
  await audio.prepareNames(['kettlebell-swing', 'row']);
  audio.update(engine.project(), engine.readClocks());
  advance(40_000); // Into the transition: the rest clip, then "A", the movement, "B", the movement, all as clips.
  sources.length = 0; spoken.length = 0;
  audio.update(engine.project(), engine.readClocks());
  const clips = sources.filter(source => source.kind === 'clip').map(source => source.clip);
  expect(clips.slice(-5)).toEqual(['rest', 'a', 'kettlebell-swing', 'b', 'row']); // after the scheduled countdown and Go
  expect(spoken).toEqual([]);
  // A movement the pack does not know falls back to the device voice for the whole announcement.
  audio.resolveMovement = lane => lane.name === 'Row' ? 'row' : undefined;
  advance(10_000); advance(40_000);
  sources.length = 0; spoken.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(sources.filter(source => source.kind === 'clip').map(source => source.clip)).toContain('rest');
  vi.runOnlyPendingTimers(); // Device speech waits for the recorded words before it.
  expect(spoken).toHaveLength(1);
});

it('shapes every beep by the chosen tone', async () => {
  const { audio, sources, engine } = setup();
  await audio.unlock(); await audio.preload(); sources.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(sources.map(source => [source.wave, source.frequency])).toEqual([['sine', 620], ['sine', 620], ['sine', 620], ['sine', 880]]);
  audio.tone = 'soft'; sources.length = 0;
  await audio.testBeeps();
  // The unlock click comes first, then the countdown and the Go, all in the lower rounder tone.
  expect(sources.map(source => [source.wave, source.frequency])).toEqual([['triangle', 495], ['triangle', 465], ['triangle', 465], ['triangle', 465], ['triangle', 660]]);
  audio.tone = 'gym'; sources.length = 0;
  await audio.testBeeps();
  // The gym clock: every beep is a 1 kHz sine, the Go held about three quarters of a second.
  expect(sources.map(source => [source.wave, source.frequency])).toEqual(Array(5).fill(['sine', 1000]));
  expect(sources.map(source => Math.round((source.stopAt! - source.at!) * 100) / 100).slice(1)).toEqual([.34, .34, .34, .74]);
  audio.tone = 'alarm'; sources.length = 0;
  await audio.testBeeps();
  expect(sources.map(source => source.wave)).toEqual(Array(5).fill('sawtooth'));
});

it('plays a recorded horn on the audio clock, the truck horn or the ship horn: a short blast per count, the full-level part for the Go, all of it at the end', async () => {
  for (const [tone, whole] of [['horn', 2.21], ['ship', 2.81]] as const) {
    const { audio, sources, engine } = setup({ horn: true });
    audio.tone = tone;
    await audio.unlock(); await audio.loadHorn(); sources.length = 0;
    audio.update(engine.project(), engine.readClocks());
    expect(sources.map(source => [source.kind, source.clip, source.at])).toEqual([['clip', tone, 137], ['clip', tone, 138], ['clip', tone, 139], ['clip', tone, 140]]);
    expect(sources.map(source => Math.round((source.stopAt! - source.at!) * 100) / 100)).toEqual([.31, .31, .31, 1.41]);
    // The Go is the same 1.4 s of either recording, so the clock holds equally long for both; only the end plays each one whole.
    expect(audio.boundaryHoldMs).toBe(1400);
    sources.length = 0;
    audio.update({ ...engine.project(), status: 'completed' }, engine.readClocks());
    expect(sources.map(source => [source.clip, Math.round((source.stopAt! - source.at!) * 100) / 100])).toEqual([[tone, whole]]);
  }
  expect([hornSpan(.08, 2.2), hornSpan(.06, 2.2), hornSpan(.18, 2.2), hornSpan(.35, 2.2), hornSpan(.35, .5)]).toEqual([.3, .3, 1.4, 2.2, .5]);
  expect([hornSpan(.08, 2.8), hornSpan(.18, 2.8), hornSpan(.35, 2.8)]).toEqual([.3, 1.4, 2.8]);
});

it('keeps one recording per recorded tone, fetched once when its tone is first played, and holds the clock only for one that has loaded', async () => {
  const { audio, sources, fetchedHorns } = setup({ horn: true });
  await audio.unlock(); await audio.loadHorn();
  // A synthesised tone asks for no recording and never holds the clock.
  expect(fetchedHorns).toEqual([]);
  expect(audio.boundaryHoldMs).toBe(0);
  audio.tone = 'ship'; sources.length = 0;
  expect(audio.boundaryHoldMs).toBe(0);
  await audio.testBeeps(); // What choosing a tone in the settings does: after the unlock click, the countdown and the Go.
  expect(sources.slice(1).map(source => source.clip)).toEqual(Array(4).fill('ship'));
  expect(audio.boundaryHoldMs).toBe(1400);
  // The truck horn has its own buffer: the ship horn's is no stand-in for it, and stays loaded beside it.
  audio.tone = 'horn'; sources.length = 0;
  expect(audio.boundaryHoldMs).toBe(0);
  await audio.testBeeps();
  expect(sources.slice(1).map(source => source.clip)).toEqual(Array(4).fill('horn'));
  expect(audio.boundaryHoldMs).toBe(1400);
  audio.tone = 'ship';
  expect(audio.boundaryHoldMs).toBe(1400);
  await audio.testBeeps(); await audio.test();
  expect(fetchedHorns).toEqual(['ship', 'horn']);
  audio.mode = 'silent';
  expect(audio.boundaryHoldMs).toBe(0);
});

it('lets a boundary that has sounded ring out with its word, has the rest names follow it, and still stops one a skip never reached', async () => {
  const { audio, sources, spoken, context, engine, advance, command } = setup({ clips: true, horn: true });
  audio.tone = 'horn';
  await audio.unlock(); await audio.preload(); await audio.loadHorn(); sources.length = 0; spoken.length = 0;
  audio.update(engine.project(), engine.readClocks()); // Work slot 1 ends at 140 with the horn, then the Rest word.
  const boundary = sources.filter(source => source.at! >= 140);
  expect(boundary.map(source => source.clip)).toEqual(['horn', 'rest']);
  context.currentTime = 140.02; advance(40_000);
  audio.update(engine.project(), engine.readClocks());
  expect(boundary.every(source => !source.cancelled)).toBe(true);
  // The rest slot's names wait for the ringing Rest word and do not say Rest again.
  expect(sources.filter(source => source.clip === 'rest')).toEqual([boundary[1]]);
  expect(spoken).toEqual([]);
  vi.advanceTimersByTime((1.42 + 2.2 + .1 - .02) * 1000 - 50);
  expect(spoken).toEqual([]);
  vi.advanceTimersByTime(100);
  expect(spoken).toEqual(['A, Kettlebell Swings. B, Row.']);
  const next = sources.filter(source => source.clip === 'horn').at(-1)!; // The transition's own boundary, 10 s ahead.
  expect(next.at).toBeCloseTo(150.02);
  command('next');
  audio.update(engine.project(), engine.readClocks());
  expect(next.cancelled).toBe(true);
});

it('says Go once when the prep countdown ends on a task pressed through by hand, and the names follow it', async () => {
  const { audio, sources, spoken, context, engine, advance } = setup({ clips: true, workout: bundledWorkout('fran'), started: 0 });
  await audio.unlock(); await audio.preload(); sources.length = 0; spoken.length = 0;
  audio.update(engine.project(), engine.readClocks()); // Preparing: the countdown and the Go at its end are scheduled.
  const prepMs = bundledWorkout('fran').prepMs;
  context.currentTime = 100 + prepMs / 1000 + .02; advance(prepMs);
  audio.update(engine.project(), engine.readClocks());
  expect(sources.filter(source => source.clip === 'go' && source.at! < 120)).toHaveLength(1); // Later ones belong to the cap.
  vi.runOnlyPendingTimers();
  expect(spoken).toHaveLength(1); // The thrusters, read after the recorded Go.
});

it('falls back to the classic beep while a horn is missing or cannot be decoded, and asks for it again the next time', async () => {
  for (const tone of ['horn', 'ship'] as const) for (const horn of [false, 'undecodable'] as const) {
    const { audio, sources, fetchedHorns } = setup({ horn });
    audio.tone = tone;
    await audio.unlock(); sources.length = 0;
    await audio.testBeeps();
    expect(sources.map(source => [source.kind, source.wave, source.frequency])).toEqual([['beep', 'sine', 660], ...Array(3).fill(['beep', 'sine', 620]), ['beep', 'sine', 880]]);
    expect(audio.boundaryHoldMs).toBe(0);
    // Only the chosen tone's recording was asked for, and more than once: a failure is not remembered.
    expect(fetchedHorns.length).toBeGreaterThan(1);
    expect(new Set(fetchedHorns)).toEqual(new Set([tone]));
  }
});

it('holds the first cues of a Start until the audio context has resumed, so Get ready and the prep countdown use the clips', async () => {
  const { audio, sources, spoken, context } = setup({ clips: true });
  await audio.unlock(); await audio.preload();
  audio.resolveMovement = lane => ({ Thrusters: 'thruster', 'Pull-Ups': 'pull-up' } as Record<string, string>)[lane.name];
  await audio.prepareNames(['thruster', 'pull-up']);
  const engine = new WorkoutEngine(compileWorkout(bundledWorkout('fran') as Workout), () => 0, 'prep-test');
  engine.command({ id: 'play', type: 'play', occurrenceId: 'ready' }); engine.tick();
  // Start: the unlock's resume is still pending when the same gesture's first frame reaches the audio layer.
  context.state = 'suspended';
  let resumed!: () => void;
  context.resume = () => new Promise<void>(resolve => { resumed = () => { context.state = 'running'; resolve(); }; });
  const unlocking = audio.unlock();
  sources.length = 0; spoken.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(spoken).toEqual([]); expect(sources).toEqual([]);
  resumed(); await unlocking;
  audio.update(engine.project(), engine.readClocks());
  expect(spoken).toEqual([]);
  const clips = sources.filter(source => source.kind === 'clip');
  expect(clips.map(source => source.clip)).toEqual(['three', 'two', 'one', 'go', 'get-ready', 'thruster']);
  expect(clips.find(source => source.clip === 'get-ready')!.at).toBe(100);
  // The unlock click, then the three countdown beeps and the Go beep of the 10-second prep.
  expect(sources.filter(source => source.kind === 'beep').map(source => source.at)).toEqual([100, 107, 108, 109, 110]);
});

it('loads the clips and the chosen horn while the output is still asked for, so a resume that never answers holds nothing back', async () => {
  const { audio, sources, fetchedHorns, context } = setup({ clips: true, horn: true });
  audio.tone = 'ship';
  // A browser without an audio output: the context stays suspended and its resume stays pending.
  context.state = 'suspended';
  context.resume = () => new Promise<void>(() => {});
  void audio.unlock();
  await settle();
  expect(audio.clipsReady).toBe(true);
  expect(fetchedHorns).toEqual(['ship']);
  // The horn is there, but with no output running nothing blows, so the clock does not wait for it at the boundaries.
  expect(audio.boundaryHoldMs).toBe(0);
  context.state = 'running';
  expect(audio.boundaryHoldMs).toBe(1400);
  // Nothing sounds, the unlock click included: there is no output to play it.
  expect(sources).toEqual([]);
});

/** Lets pending promise callbacks run, as many turns as a load of clips takes. */
async function settle() { for (let turn = 0; turn < 100; turn++) await Promise.resolve(); }

it('a Start waits until the session can sound as chosen: the output, the clips, its names and the chosen horn', async () => {
  const { audio, sources, spoken, context } = setup({ clips: true, horn: true });
  audio.tone = 'ship';
  audio.resolveMovement = lane => ({ Thrusters: 'thruster', 'Pull-Ups': 'pull-up' } as Record<string, string>)[lane.name];
  // The tap on a card's Start: nothing has loaded yet and the output is still asked for.
  context.state = 'suspended';
  let resumed!: () => void;
  context.resume = () => new Promise<void>(resolve => { resumed = () => { context.state = 'running'; resolve(); }; });
  void audio.unlock();
  let ready = false;
  void audio.whenReady(['thruster', 'pull-up']).then(() => { ready = true; });
  await settle();
  // Every recording is there, and the Start still waits for the output.
  expect(audio.clipsReady).toBe(true);
  expect(audio.boundaryHoldMs).toBe(0);
  expect(ready).toBe(false);
  resumed(); await settle();
  expect(ready).toBe(true);
  expect(audio.boundaryHoldMs).toBe(1400);
  // The session that starts now announces with the clips and the horn from its first frame.
  const engine = new WorkoutEngine(compileWorkout(bundledWorkout('fran') as Workout), () => 0, 'card-start');
  engine.command({ id: 'play', type: 'play', occurrenceId: 'ready' }); engine.tick();
  sources.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(spoken).toEqual([]);
  expect(sources.map(source => source.clip)).toEqual(['ship', 'three', 'ship', 'two', 'ship', 'one', 'ship', 'go', 'get-ready', 'thruster']);
});

it('a Start stops waiting after two seconds: without an output or a server the session begins all the same', async () => {
  const { audio, context } = setup({ clips: true });
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  context.state = 'suspended';
  context.resume = () => new Promise<void>(() => {});
  void audio.unlock();
  let ready = false;
  void audio.whenReady(['thruster']).then(() => { ready = true; });
  vi.advanceTimersByTime(1999); await settle();
  expect(ready).toBe(false);
  vi.advanceTimersByTime(1); await settle();
  expect(ready).toBe(true);
});

it('a Start waits for nothing the sound mode does not play', async () => {
  const { audio } = setup({ clips: true });
  // A server that never answers: the voice clips stay on their way.
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  let ready = '';
  audio.mode = 'silent';
  void audio.whenReady(['thruster']).then(() => { ready += 'silent '; });
  audio.mode = 'beeps';
  void audio.unlock();
  void audio.whenReady(['thruster']).then(() => { ready += 'beeps '; });
  audio.mode = 'voice'; audio.cueSource = 'device';
  void audio.whenReady(['thruster']).then(() => { ready += 'device voice '; });
  audio.cueSource = 'clips';
  void audio.whenReady(['thruster']).then(() => { ready += 'recorded voice '; });
  await settle();
  expect(ready).toBe('silent beeps device voice ');
});

it('AUD-10: a name written as an alias is announced as written, never with its record’s clip', () => {
  const { audio } = setup();
  audio.resolveMovement = lane => ({ 'Plank Rows': 'renegade-row', 'Renegade Rows': 'renegade-row', 'renegade row': 'renegade-row', 'AbMat Sit-Ups': 'abmat-sit-up', 'Pogo hops': 'pogo-hop' } as Record<string, string>)[lane.name];
  expect(audio.nameKey({ name: 'Renegade Rows' })).toBe('renegade-row');
  expect(audio.nameKey({ name: 'renegade row' })).toBe('renegade-row'); // Spelling is loose, the words are not.
  expect(audio.nameKey({ name: 'Plank Rows' })).toBe('text/plank-row');
  expect(audio.nameKey({ name: 'Plank Rows', spokenName: 'Renegade Rows' })).toBe('renegade-row'); // A spoken name decides what is said.
  expect(audio.nameKey({ name: 'AbMat Sit-Ups' })).toBe('abmat-sit-up'); // The record's own name, recorded through its spoken name.
  expect(audio.nameKey({ name: 'Pogo hops' })).toBe('text/pogo-hop'); // Your own record has no recording: the device voice reads it.
  expect(audio.nameKey({ name: 'Row', movement: 'row' })).toBe('row');
});

it('AUD-10: a household record of its own plays the bundled clip when it is written as a bundled name', () => {
  const { audio } = setup();
  // The household made "Kettlebell Halos" before the catalogue had it, under an id of its own.
  audio.resolveMovement = lane => ({ 'Kettlebell Halos': 'my-halos', 'Halos': 'my-halos', 'SkiErg': 'my-ski' } as Record<string, string>)[lane.name];
  expect(audio.nameKey({ name: 'Kettlebell Halos' })).toBe('kettlebell-halo');
  expect(audio.nameKey({ name: 'kettlebell halo', movement: 'my-halos' })).toBe('kettlebell-halo');
  expect(audio.nameKey({ name: 'SkiErg' })).toBe('ski'); // The clip of the name says the record's spoken name.
  expect(audio.nameKey({ name: 'Ski Air' })).toBe('ski');
  expect(audio.nameKey({ name: 'Halos' })).toBe('text/halo'); // An alias stays a clip of its own.
  audio.resolveMovement = undefined;
  expect(audio.nameKey({ name: 'Renegade Row Push-Ups' })).toBe('renegade-row-push-ups');
});

it('AUD-10: the packs record every alias of a bundled record, and every name a bundled workout writes', () => {
  const { audio } = setup();
  const catalogue = new Catalogue(seedMovements);
  audio.resolveMovement = lane => catalogue.resolve(lane)?.id;
  const phrases = JSON.parse(readFileSync(new URL('../../packages/domain/src/generated/cue-phrases.json', import.meta.url), 'utf8')) as Record<string, string>;
  const recorded = new Set([...seedMovements.map(record => record.id), ...Object.keys(phrases).map(slug => `text/${slug}`)]);
  const written = [...bundledWorkouts.flatMap(workout => collectPrescriptions(workout)), ...seedMovements.flatMap(record => [record.name, record.shortName, ...(record.aliases ?? [])]).filter((name): name is string => Boolean(name)).map(name => ({ name }))];
  expect(written.length).toBeGreaterThan(1500);
  expect(written.map(lane => audio.nameKey(lane)).filter(key => !recorded.has(key))).toEqual([]);
  expect(phrases['plank-row']).toBe('Plank Rows'); // Other words: a clip of their own, as written.
  // An abbreviation is said in full, with its record's clip, and the packs carry no clip of the letters.
  expect(audio.nameKey({ name: 'DB RDLs' })).toBe('dumbbell-romanian-deadlift');
  expect(audio.nameKey({ name: 'C2B' })).toBe('chest-to-bar-pull-up');
  expect(audio.nameKey({ name: 'Row (cal)' })).toBe('row');
  expect(Object.keys(phrases).filter(slug => ['db-rdl', 'c2b', 'row-cal'].includes(slug))).toEqual([]);
  // One the catalogue does not know stays the device voice's.
  expect(audio.nameKey({ name: 'DB Pogo Hops' })).toBe('text/db-pogo-hop');
  // A household's own alias for a bundled record is said in full as well.
  audio.resolveMovement = lane => lane.name === 'KB Halo Rounds' ? 'kettlebell-halo' : undefined;
  expect(audio.nameKey({ name: 'KB Halo Rounds' })).toBe('kettlebell-halo');
});

it('names no movement in a quick timer: the lead words play alone, as speech and as clips (UI-30)', async () => {
  const timer = quickTimerWorkout(DEFAULT_QUICK_TIMER);
  // Without the flag the countdown names the placeholder movement.
  const named = setup({ workout: timer, started: 1000 });
  await named.audio.unlock();
  named.audio.update(named.engine.project(), named.engine.readClocks());
  vi.runOnlyPendingTimers();
  expect(named.spoken).toEqual(['Get ready. Work.']);

  // The flag comes with the update itself, so the first cue of a session started in the tap already has it.
  const spoken = setup({ workout: timer, started: 1000 });
  await spoken.audio.unlock();
  spoken.audio.update(spoken.engine.project(), spoken.engine.readClocks(), true);
  // Into the first work slot and on to the first rest: Rest is said, and nothing after it.
  spoken.advance(9000 + 20_000 + 1000);
  spoken.audio.update(spoken.engine.project(), spoken.engine.readClocks(), true);
  vi.runOnlyPendingTimers();
  expect(spoken.spoken).toEqual(['Get ready.', 'Rest.']);

  const clips = setup({ clips: true, workout: timer, started: 1000 });
  await clips.audio.unlock(); await clips.audio.preload(); clips.sources.length = 0;
  clips.audio.update(clips.engine.project(), clips.engine.readClocks(), true);
  vi.runOnlyPendingTimers();
  expect(clips.sources.filter(source => source.kind === 'clip').map(source => source.clip)).toEqual(['three', 'two', 'one', 'go', 'get-ready']);
  expect(clips.spoken).toEqual([]);
});

it('plays the party horn on a tap at the beep volume, apart from the cues: a pause does not cut it, and Silent mode keeps it silent (AUD-11)', async () => {
  const { audio, sources, fetchedHorns, engine, command } = setup({ horn: true });
  // Switched on, it loads with the session's sound, before the first tap.
  audio.fun = true;
  await audio.unlock();
  await vi.waitFor(() => expect(fetchedHorns).toContain('party'));
  sources.length = 0;
  await audio.playPartyHorn();
  await audio.playPartyHorn();
  expect(sources.map(source => [source.kind, source.clip])).toEqual([['clip', 'party'], ['clip', 'party']]);
  expect(fetchedHorns.filter(tone => tone === 'party')).toHaveLength(1);
  audio.update(engine.project(), engine.readClocks());
  command('pause');
  audio.update(engine.project(), engine.readClocks());
  expect(sources.filter(source => source.clip === 'party').some(source => source.cancelled || source.stopAt !== undefined)).toBe(false);
  audio.mode = 'silent';
  sources.length = 0;
  await audio.playPartyHorn();
  expect(sources).toEqual([]);

  // Switched off, nothing asks for the file until a tap does.
  const off = setup({ horn: true });
  await off.audio.unlock();
  expect(off.fetchedHorns).not.toContain('party');
  await off.audio.playPartyHorn();
  expect(off.fetchedHorns).toContain('party');
});

it('says Paused once when the user pauses: not again for a step while paused, and not for the pause of a hidden page', async () => {
  const { audio, sources, engine, command } = setup({ clips: true });
  await audio.unlock(); await audio.preload();
  audio.update(engine.project(), engine.readClocks());
  command('pause'); sources.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(command('next')).toBe(true);
  audio.update(engine.project(), engine.readClocks());
  expect(sources.filter(source => source.clip === 'paused')).toHaveLength(1);
  command('resume'); sources.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(sources.filter(source => source.clip === 'resume')).toHaveLength(1);
  command('pause', { reason: 'hidden' }); sources.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(sources.filter(source => source.clip === 'paused')).toHaveLength(0);
});

it('asks for the voice list again when it could not be read, instead of keeping the device voice until a reload', async () => {
  const { audio } = setup({ clips: true });
  const working = globalThis.fetch;
  let down = true;
  vi.stubGlobal('fetch', async (url: string) => down ? Promise.reject(new TypeError('offline')) : working(url));
  expect(await audio.listPacks()).toEqual([]);
  down = false;
  expect((await audio.listPacks()).map(pack => pack.id)).toEqual(['british', 'american']);
});

it('keeps the voice chosen last when the one chosen before it finishes loading later', async () => {
  const { audio } = setup({ clips: true });
  await audio.listPacks();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.stubGlobal('fetch', async (url: string) => {
    const name = url.replace(/^.*\/(.*)\.mp3$/, '$1');
    if (url.includes('/british/')) { await gate; return { ok: true, arrayBuffer: async () => new TextEncoder().encode(`british-${name}`).buffer }; }
    return { ok: true, arrayBuffer: async () => new TextEncoder().encode(`american-${name}`).buffer };
  });
  audio.cuePack = 'british';
  const slow = audio.preload();
  // The first load is under way, waiting for its recordings, when the other voice is chosen.
  await settle();
  audio.cuePack = 'american';
  await audio.preload();
  release(); await slow;
  const clips = [...(audio as unknown as { clips: Map<string, { name: string }> }).clips.values()].map(clip => clip.name);
  expect(clips).toHaveLength(CUE_NAMES.length);
  expect(clips.every(name => name.startsWith('american-'))).toBe(true);
});

/**
 * The partner circuit with some of its four stations rewritten, by slot number, and with another rest between its
 * stations (10 s as bundled), another length of each station (40 s) or another number of rounds (5).
 */
function circuitWith(lanes: Record<number, { A: object; B?: object }>, { restMs = 10_000, slotMs = 40_000, rounds = 5 } = {}): Workout {
  const workout = structuredClone(partnerCircuit) as Workout;
  const circuit = workout.sections[0].body as unknown as { count: number; body: { betweenChildrenRestMs: number; children: { durationMs: number; assignments: object }[] } };
  circuit.count = rounds;
  circuit.body.betweenChildrenRestMs = restMs;
  for (const slot of circuit.body.children) slot.durationMs = slotMs;
  for (const [slot, assignments] of Object.entries(lanes)) circuit.body.children[Number(slot) - 1].assignments = structuredClone(assignments);
  return workout;
}

it('AUD-04: a pair with the same movement hears it once, as Both, whatever its loads; a different name is said for each', async () => {
  // Prep, 10 s before the first station: the same words in another case, and a load only B carries.
  const same = setup({ started: 0, workout: circuitWith({ 1: { A: { name: 'Arm Circles' }, B: { name: 'arm circles', load: { value: 5, unit: 'kg' }, notes: 'Slow.' } } }) });
  await same.audio.unlock(); same.spoken.length = 0;
  same.audio.update(same.engine.project(), same.engine.readClocks());
  expect(same.spoken).toEqual(['Get ready. Both, Arm Circles.']);
  // What is spoken decides, not what is written: a spoken name of its own keeps the two apart.
  const apart = setup({ started: 0, workout: circuitWith({ 1: { A: { name: 'Arm Circles' }, B: { name: 'Arm Circles', spokenName: 'Arm circles, backwards' } } }) });
  await apart.audio.unlock(); apart.spoken.length = 0;
  apart.audio.update(apart.engine.project(), apart.engine.readClocks());
  expect(apart.spoken).toEqual(['Get ready. A, Arm Circles. B, Arm circles, backwards.']);
});

it('AUD-04: with a recorded voice the Both clip and one name clip stand for the pair, at the start of a rest too', async () => {
  const lanes = { A: { name: 'Arm Circles' }, B: { name: 'Arm Circles' } };
  const { audio, sources, spoken, engine, advance } = setup({ clips: true, started: 0, workout: circuitWith({ 1: lanes, 2: lanes }) });
  await audio.unlock(); await audio.preload();
  const key = audio.nameKey(lanes.A);
  await audio.prepareNames([key]);
  sources.length = 0; spoken.length = 0;
  audio.update(engine.project(), engine.readClocks());
  const clips = () => sources.filter(source => source.kind === 'clip' && !['three', 'two', 'one', 'go'].includes(source.clip!)).map(source => source.clip);
  expect(clips()).toEqual(['get-ready', 'both', key]);
  advance(10_000); audio.update(engine.project(), engine.readClocks());
  advance(40_000); // Into the transition before the second station, which both share as well.
  sources.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(clips()).toEqual(['rest', 'both', key]);
  expect(spoken).toEqual([]);
});

/** The clips of the voice in the order they start, each with its start on the audio clock; the countdown's numbers and words left out. */
const voiced = (sources: Source[]) => sources.filter(source => source.kind === 'clip' && !source.cancelled && !['three', 'two', 'one', 'go', 'rest'].includes(source.clip!)).sort((a, b) => a.at! - b.at!).map(source => [source.clip, Math.round(source.at! * 100) / 100]);
const resolveCircuit = (lane: { name: string }) => ({ 'Kettlebell Swings': 'kettlebell-swing', Row: 'row', Burpees: 'burpee', 'Air Squats': 'air-squat' } as Record<string, string>)[lane.name];

it('AUD-03: a timed movement followed straight away by the next says Next and who does what, ending a second before the three', async () => {
  const { audio, sources, spoken, engine, advance } = setup({ clips: true, workout: circuitWith({}, { restMs: 0 }) });
  audio.resolveMovement = resolveCircuit;
  await audio.unlock(); await audio.preload();
  await audio.prepareNames(['kettlebell-swing', 'row', 'burpee', 'air-squat']);
  sources.length = 0;
  audio.update(engine.project(), engine.readClocks()); // Station 1 of 40 s; the audio clock reads 100, the three sounds at 137.
  // Five clips of 2.2 s in this fixture: Next and its pause, then A, the movement, B, the movement, .08 s apart.
  expect(voiced(sources)).toEqual([['next', 124.58], ['a', 126.88], ['kettlebell-swing', 129.16], ['b', 131.44], ['row', 133.72]]);
  expect(133.72 + 2.2 + .08).toBeCloseTo(137 - 1);
  // The countdown and the boundary stand where they stood.
  expect(sources.filter(source => source.kind === 'beep').map(source => source.at)).toEqual([137, 138, 139, 140]);
  expect(spoken).toEqual([]);
  // The last station of the last round: nothing follows by itself, so nothing is named.
  for (let slot = 1; slot < 4; slot++) advance(40_000);
  for (let round = 1; round < 5; round++) { advance(60_000); for (let slot = 0; slot < 4; slot++) advance(40_000); }
  expect(engine.project().nextWork).toBeUndefined();
  sources.length = 0;
  audio.update(engine.project(), engine.readClocks());
  expect(voiced(sources)).toEqual([]);
});

it('AUD-03: the rest decides who names the next movement: a short one leaves it to the movement before, a longer one says it itself, a long one twice', async () => {
  const names = ['kettlebell-swing', 'row', 'burpee', 'air-squat'];
  // A rest of 5 s cannot carry the names: the movement before it does, and the rest keeps to its word.
  const short = setup({ clips: true, workout: circuitWith({}, { restMs: 5000 }) });
  short.audio.resolveMovement = resolveCircuit;
  await short.audio.unlock(); await short.audio.preload(); await short.audio.prepareNames(names);
  short.sources.length = 0;
  short.audio.update(short.engine.project(), short.engine.readClocks());
  expect(voiced(short.sources).map(([clip]) => clip)).toEqual(['next', 'a', 'kettlebell-swing', 'b', 'row']);
  short.advance(40_000); short.sources.length = 0;
  short.audio.update(short.engine.project(), short.engine.readClocks());
  expect(voiced(short.sources)).toEqual([]);
  // A rest of 10 s says the names at its start, as before, and the movement before it says nothing.
  const usual = setup({ clips: true });
  usual.audio.resolveMovement = resolveCircuit;
  await usual.audio.unlock(); await usual.audio.preload(); await usual.audio.prepareNames(names);
  usual.sources.length = 0;
  usual.audio.update(usual.engine.project(), usual.engine.readClocks());
  expect(voiced(usual.sources)).toEqual([]);
  // The minute between two rounds: the names at its start, and again before its countdown.
  for (let step = 0; step < 7; step++) usual.advance(step % 2 ? 10_000 : 40_000);
  expect(usual.engine.project().current.phase).toBe('roundRest');
  usual.sources.length = 0;
  usual.audio.update(usual.engine.project(), usual.engine.readClocks());
  const said = voiced(usual.sources);
  expect(said.map(([clip]) => clip)).toEqual(['a', 'row', 'b', 'kettlebell-swing', 'next', 'a', 'row', 'b', 'kettlebell-swing']);
  expect(said[4]).toEqual(['next', 144.58]); // 60 s of rest from 100: the three at 157.
});

it('AUD-03: a preview that does not fit is left out, a pause places it anew, and one whose start has passed is never said late', async () => {
  // Stations of 14 s: after the station's first two seconds, 11.42 s of clips no longer end a second before the three.
  const tight = setup({ clips: true, workout: circuitWith({}, { restMs: 0, slotMs: 14_000 }) });
  tight.audio.resolveMovement = resolveCircuit;
  await tight.audio.unlock(); await tight.audio.preload(); await tight.audio.prepareNames(['kettlebell-swing', 'row']);
  tight.sources.length = 0;
  tight.audio.update(tight.engine.project(), tight.engine.readClocks());
  expect(voiced(tight.sources)).toEqual([]);
  expect(tight.sources.filter(source => source.kind === 'beep')).toHaveLength(4);

  const { audio, sources, context, engine, command, advance } = setup({ clips: true, workout: circuitWith({}, { restMs: 0 }) });
  audio.resolveMovement = resolveCircuit;
  await audio.unlock(); await audio.preload(); await audio.prepareNames(['kettlebell-swing', 'row']);
  audio.update(engine.project(), engine.readClocks());
  advance(17_000); command('pause');
  audio.update(engine.project(), engine.readClocks());
  expect(sources.filter(source => source.clip === 'next').every(source => source.cancelled)).toBe(true);
  sources.length = 0; context.currentTime = 500;
  command('resume');
  audio.update(engine.project(), engine.readClocks());
  expect(voiced(sources).filter(([clip]) => clip !== 'resume')[0]).toEqual(['next', 507.58]); // 23 s left from 500: the three at 520.
  // Paused again in the middle of the preview and resumed: its start has passed, so it stays away.
  advance(12_000); command('pause');
  audio.update(engine.project(), engine.readClocks());
  sources.length = 0; context.currentTime = 600;
  command('resume');
  audio.update(engine.project(), engine.readClocks());
  expect(voiced(sources).map(([clip]) => clip)).toEqual(['resume']);
  expect(sources.filter(source => source.kind === 'beep').map(source => source.at)).toEqual([608, 609, 610, 611]);
});

it('AUD-03: the device voice says the preview at a fixed lead, once for a pair with the same movement, and the setting switches it off', async () => {
  const lanes = { A: { name: 'Arm Circles' }, B: { name: 'Arm Circles' } };
  const { audio, spoken, engine } = setup({ workout: circuitWith({ 2: lanes }, { restMs: 0 }) });
  await audio.unlock(); spoken.length = 0;
  audio.update(engine.project(), engine.readClocks());
  vi.advanceTimersByTime(31_900); // One movement for both: four seconds of lead before the gap and the three, 8 s before the end.
  expect(spoken).toEqual([]);
  vi.advanceTimersByTime(200);
  expect(spoken).toEqual(['Next. Both, Arm Circles.']);

  const pair = setup({ workout: circuitWith({}, { restMs: 0 }) });
  await pair.audio.unlock(); pair.spoken.length = 0;
  pair.audio.update(pair.engine.project(), pair.engine.readClocks());
  vi.advanceTimersByTime(30_100); // Two movements: 10 s before the end.
  expect(pair.spoken).toEqual(['Next. A, Kettlebell Swings. B, Row.']);

  const off = setup({ workout: circuitWith({}, { restMs: 0 }) });
  off.audio.previewNext = false;
  await off.audio.unlock(); off.spoken.length = 0;
  off.audio.update(off.engine.project(), off.engine.readClocks());
  vi.advanceTimersByTime(36_000);
  expect(off.spoken).toEqual([]);
});

it('AUD-03: the last movement of a block names the next block’s first when that starts by itself, and nothing before a Ready gate', async () => {
  const twoBlocks = (transitionAfter: 'manualReady' | 'automatic') => {
    const workout = circuitWith({}, { restMs: 0, rounds: 1 });
    workout.sections.push(JSON.parse(JSON.stringify(workout.sections[0]).replaceAll('"id":"', '"id":"second-')));
    workout.sections[0].transitionAfter = transitionAfter;
    return workout;
  };
  for (const [transitionAfter, expected] of [['automatic', ['next', 'a', 'row', 'b', 'kettlebell-swing']], ['manualReady', []]] as const) {
    const { audio, sources, engine, advance } = setup({ clips: true, workout: twoBlocks(transitionAfter) });
    audio.resolveMovement = resolveCircuit;
    await audio.unlock(); await audio.preload(); await audio.prepareNames(['kettlebell-swing', 'row']);
    for (let slot = 1; slot < 4; slot++) advance(40_000);
    expect(engine.project().nextWork?.sectionIndex).toBe(1);
    sources.length = 0;
    audio.update(engine.project(), engine.readClocks());
    expect(voiced(sources).map(([clip]) => clip)).toEqual(expected);
  }
});

it('AUD-03: an interval of an EMOM says Next before its countdown, an early Done says it at once instead, and never twice', async () => {
  const names = ['row', 'burpee'];
  const resolve = (lane: { name: string }) => ({ Row: 'row', Burpees: 'burpee' } as Record<string, string>)[lane.name];
  const start = async () => {
    const run = setup({ clips: true, workout: partnerEmom16 });
    run.audio.resolveMovement = resolve;
    await run.audio.unlock(); await run.audio.preload(); await run.audio.prepareNames(names);
    run.sources.length = 0;
    run.audio.update(run.engine.project(), run.engine.readClocks()); // The first minute: Row and Burpees, then they swap.
    return run;
  };
  // Nobody taps Done: the preview ends a second before the three, which sounds at 157 on the audio clock.
  const untouched = await start();
  expect(voiced(untouched.sources)).toEqual([['next', 144.58], ['a', 146.88], ['burpee', 149.16], ['b', 151.44], ['row', 153.72]]);
  // Done after twenty seconds: said at once, and the one before the countdown is taken back.
  const early = await start();
  early.advance(20_000); early.command('done');
  early.audio.update(early.engine.project(), early.engine.readClocks());
  expect(voiced(early.sources).map(([clip]) => clip)).toEqual(['next', 'a', 'burpee', 'b', 'row']);
  expect(voiced(early.sources)[0]).toEqual(['next', 100.2]);
  expect(early.sources.filter(source => source.clip === 'next')).toHaveLength(2);
  // A pause and a resume in the same minute schedule its countdown again, and no second preview.
  early.advance(5_000); early.command('pause');
  early.audio.update(early.engine.project(), early.engine.readClocks());
  early.sources.length = 0; early.context.currentTime = 300;
  early.command('resume');
  early.audio.update(early.engine.project(), early.engine.readClocks());
  expect(voiced(early.sources).map(([clip]) => clip)).toEqual(['resume']);
  expect(early.sources.filter(source => source.kind === 'beep')).toHaveLength(4);
  // Done while the scheduled preview is being said: it stands, and nothing is said on top of it.
  const late = await start();
  late.advance(47_000); late.context.currentTime = 147; late.command('done');
  late.audio.update(late.engine.project(), late.engine.readClocks());
  expect(voiced(late.sources).map(([clip]) => clip)).toEqual(['next', 'a', 'burpee', 'b', 'row']);
  expect(late.sources.filter(source => source.clip === 'next')).toHaveLength(1);
});

it('AUD-03: the same movement again is not announced as next: not every minute of an EMOM, not after its Done, and not with another load', async () => {
  const sameRow = setup({ clips: true, workout: bundledWorkout('row-burpee-clean-jerk-e2mom-40') });
  sameRow.audio.resolveMovement = () => 'row';
  await sameRow.audio.unlock(); await sameRow.audio.preload(); await sameRow.audio.prepareNames(['row']);
  sameRow.sources.length = 0;
  sameRow.audio.update(sameRow.engine.project(), sameRow.engine.readClocks());
  sameRow.advance(30_000); sameRow.command('done');
  sameRow.audio.update(sameRow.engine.project(), sameRow.engine.readClocks());
  expect(voiced(sameRow.sources)).toEqual([]);
  expect(sameRow.sources.filter(source => source.kind === 'beep').length).toBeGreaterThan(0); // The countdown and the Done are there.
  // Swings again with a heavier bell: the stations differ, what is said does not.
  const heavier = setup({ workout: circuitWith({ 1: { A: { name: 'Kettlebell Swings', load: { value: 16, unit: 'kg' } }, B: { name: 'Row' } }, 2: { A: { name: 'Kettlebell Swings', load: { value: 24, unit: 'kg' } }, B: { name: 'Row' } } }, { restMs: 0 }) });
  await heavier.audio.unlock(); heavier.spoken.length = 0;
  heavier.audio.update(heavier.engine.project(), heavier.engine.readClocks());
  vi.advanceTimersByTime(36_000);
  expect(heavier.spoken).toEqual([]);
});
