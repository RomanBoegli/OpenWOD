import type { ClockValues, Projection } from '../../../packages/engine/src';
import truckHornUrl from './assets/truck-horn.m4a';
import shipHornUrl from './assets/ship-horn.m4a';
import partyHornUrl from './assets/dj-airhorn.m4a';
import { isAbbreviated, movementKey, movementSlug } from '../../../packages/domain/src/catalogue';
import { seedMovements } from '../../../packages/domain/src/movements';
import { SHORT_REST_MS, straightAfter } from './next-up';

export type SoundMode = 'voice' | 'beeps' | 'silent';
/**
 * The character of the synthesised beeps: a plain sine, a lower and rounder triangle, a higher and edgier square wave, the gym
 * timer (a pure 1 kHz tone held at full level with a hard start and stop, about 0.3 s for each count and 0.75 s for the Go, measured
 * from a recording of a gym clock: BEEP BEEP BEEP, BEEEEP), the alarm, a harsh sawtooth held three times as long as the classic beep,
 * or one of the two horns, recordings rather than synthesised tones (see hornSpan): the truck horn, stored as 'horn' since it
 * was the only one, and the ship horn.
 */
export type BeepTone = 'classic' | 'soft' | 'sharp' | 'gym' | 'alarm' | 'horn' | 'ship';
export const BEEP_TONES: [BeepTone, string][] = [['classic', 'Classic'], ['soft', 'Soft'], ['sharp', 'Sharp'], ['gym', 'Gym timer'], ['alarm', 'Alarm'], ['horn', 'Truck horn'], ['ship', 'Ship horn']];
/** The recorded tones and the recording each one plays; every other tone is synthesised. */
const HORNS = { horn: truckHornUrl, ship: shipHornUrl };
type RecordedTone = keyof typeof HORNS;
const isRecorded = (tone: BeepTone): tone is RecordedTone => tone in HORNS;
interface Tone { wave: OscillatorType; pitch: number; gain: number; tail: number; /** One fixed pitch for every beep, in Hz. */ fixed?: number; /** Held at full level until the end, capped at this many seconds. */ hold?: number }
const TONES: Record<Exclude<BeepTone, RecordedTone>, Tone> = { classic: { wave: 'sine', pitch: 1, gain: 1, tail: 1 }, soft: { wave: 'triangle', pitch: .75, gain: .9, tail: 1.6 }, sharp: { wave: 'square', pitch: 1.25, gain: .4, tail: .8 }, gym: { wave: 'sine', pitch: 1, fixed: 1000, gain: 1.2, tail: 4, hold: .8 }, alarm: { wave: 'sawtooth', pitch: 1, gain: .6, tail: 3.2, hold: 1.2 } };
/**
 * How much of a recorded horn a beep plays, in seconds: a short blast for each countdown second and a Done, the full-level
 * part (1.4 s) at the Go or Rest boundary, and the whole recording (the truck horn's 2.2 s, the ship horn's 2.8 s, each held
 * then fading) when the workout is complete. Both recordings are longer than 1.4 s, so both hold the clock equally long.
 */
export function hornSpan(length: number, duration: number): number {
  return Math.min(duration, length >= .3 ? Infinity : length >= .15 ? 1.4 : .3);
}
/** How long a Start waits for the sound at most, in milliseconds: for the output and for the recordings (see whenReady). */
const START_WAIT_MS = 2000;
export type CueSource = 'clips' | 'device';
export type CueName = 'get-ready' | 'go' | 'rest' | 'switch' | 'three' | 'two' | 'one' | 'paused' | 'resume' | 'complete' | 'a' | 'b' | 'both' | 'next' | 'last-interval' | 'a-waiting' | 'b-waiting' | 'ended';
/** A recorded voice pack: fixed cues plus, when `names` is set, one clip per bundled movement under names/<id>.mp3 and one per alias under names/text/<slug>.mp3. */
export interface CuePack { id: string; label: string; voice?: string; names?: number }
export const CUE_NAMES: CueName[] = ['get-ready', 'go', 'rest', 'switch', 'three', 'two', 'one', 'paused', 'resume', 'complete', 'a', 'b', 'both', 'next', 'last-interval', 'a-waiting', 'b-waiting', 'ended'];
type Lane = { name: string; spokenName?: string; movement?: string };
/** The written names each bundled record's clip stands for: its name and its spoken name (the packs say `spokenName ?? name`). */
const RECORDED = new Map(seedMovements.map(record => [record.id, [record.name, record.spokenName].filter((text): text is string => Boolean(text)).map(movementKey)]));
/** The same by what is said: a name's key, then a spoken name's, to the record whose clip says it. */
const RECORDED_TEXT = new Map<string, string>();
for (const record of seedMovements) RECORDED_TEXT.set(movementKey(record.name), record.id);
for (const record of seedMovements) if (record.spokenName && !RECORDED_TEXT.has(movementKey(record.spokenName))) RECORDED_TEXT.set(movementKey(record.spokenName), record.id);
type Assignment = { A: Lane; B?: Lane };
/** One clip of an announcement and the pause after it, in seconds. */
type Spoken = { buffer: AudioBuffer; gap: number };
/** A rest from this length on says its names a second time, before its countdown (AUD-03). */
const LONG_REST_MS = 30_000;
/** The preview of what comes next ends this long before the "three" of the countdown, in seconds. */
const PREVIEW_GAP = 1;
/** A slot's first seconds belong to its own boundary word and names: a preview that would start in them is left out. */
const PREVIEW_CLEAR = 2;
/** The device voice cannot be measured ahead, so its preview starts at a fixed lead before the "three": one movement, or two. */
const PREVIEW_SPEECH = { one: 4, two: 6 };
/** What is said of a lane: its spoken name where it has one, else the name as written. */
const spokenText = (lane: Lane): string => lane.spokenName ?? lane.name;
const COUNTDOWN: Record<1 | 2 | 3, CueName> = { 1: 'one', 2: 'two', 3: 'three' };

const PREFERRED = /enhanced|premium|siri|natural|neural|hd\b/i;
const NOVELTY = /bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|organ|superstar|trinoids|whisper|wobble|zarvox|albert|fred|junior|kathy|ralph|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley/i;

/** Ranks installed voices: the user's choice first, then enhanced/neural voices in the interface language, then local ones. */
function voiceScore(voice: SpeechSynthesisVoice, lang = 'en'): number {
  const sameLanguage = voice.lang.toLowerCase().startsWith(lang.toLowerCase());
  return (sameLanguage ? 40 : 0) + (PREFERRED.test(voice.name) ? 30 : 0) + (voice.localService ? 10 : 0) + (voice.default ? 5 : 0) - (NOVELTY.test(voice.name) ? 50 : 0);
}

export function sortVoices(voices: SpeechSynthesisVoice[], lang = 'en'): SpeechSynthesisVoice[] {
  return [...voices].sort((a, b) => voiceScore(b, lang) - voiceScore(a, lang) || a.name.localeCompare(b.name, 'en'));
}

export function pickDefaultVoice(voices: SpeechSynthesisVoice[], lang = 'en'): SpeechSynthesisVoice | undefined {
  return sortVoices(voices, lang).find(voice => voiceScore(voice, lang) > 0);
}

/** Disposable audio adapter. Scheduled sound never advances the workout. */
export class WorkoutAudio {
  /** The session the last update saw paused, if it was (see update). */
  private pausedIn = '';
  private context?: AudioContext;
  private sources: AudioScheduledSourceNode[] = [];
  /** The boundary beep and the word after it, so a boundary already sounding can ring out when the next slot starts. */
  private ringing?: { at: number; end: number; word?: CueName; sources: AudioScheduledSourceNode[] };
  /** Device speech held back until a ringing boundary has finished; cleared with everything else. */
  private timers: ReturnType<typeof setTimeout>[] = [];
  private collecting?: AudioScheduledSourceNode[];
  private token = '';
  private spoken = new Set<string>();
  private clips = new Map<CueName, AudioBuffer>();
  private preloading?: Promise<void>;
  /** The pack the load under way was asked for, known before the load itself learns which pack it got. */
  private preloadingFor?: string;
  mode: SoundMode = 'voice';
  cueSource: CueSource = 'clips';
  /** Voice volume, for the recorded clips and the device voice. */
  volume = .7;
  /** The beeps have their own level so they can cut through music while the voice stays conversational. */
  beepVolume = .7;
  /** A quick timer has no movement to name (UI-30): the lead words play, and no name follows them. */
  nameless = false;
  /** Whether the next movement is said before the countdown of a timed movement and of a long rest (AUD-03); a setting, on by default. */
  previewNext = true;
  /** Whether the fun buttons are switched on (AUD-11): then the party horn loads with the session's sound, ready for its first tap. */
  fun = false;
  private party?: AudioBuffer;
  private partyLoading?: Promise<void>;
  /** Oscillator amplitude for the beep slider: squared so the low end stays gentle, the top is close to full scale (about -6 dBFS). */
  private get beepGain() { return this.beepVolume * this.beepVolume * .5; }
  tone: BeepTone = 'classic';
  /** The decoded horns, once loaded, one buffer per recorded tone; until then, or if one fails, its tone plays the classic beep. */
  private horns: Partial<Record<RecordedTone, AudioBuffer>> = {};
  private hornsLoading: Partial<Record<RecordedTone, Promise<void>>> = {};
  /** The chosen tone's recording, when it is a recorded tone and has loaded. */
  private get horn(): AudioBuffer | undefined { return isRecorded(this.tone) ? this.horns[this.tone] : undefined; }
  /** Base URL for the pre-rendered cue clips; packs live in subfolders listed by packs.json. */
  clipBase = `${import.meta.env.BASE_URL}cues/`;
  /** Chosen pack id; '' means the first available. */
  cuePack = '';
  packs: CuePack[] = [];
  private loadedPack = '';
  /** Recorded movement names of the loaded pack, by clip key: a movement id, or text/<slug> for a written name (see nameKey). */
  private names = new Map<string, AudioBuffer>();
  private namesPack = '';
  /** Maps a prescription to its movement record id so its recorded name can be found; set by the app from the catalogue. */
  resolveMovement?: (lane: Lane) => string | undefined;
  onError?: (message: string) => void;
  /** Reports whether every clip decoded, once preloading finishes. */
  onClips?: (ready: boolean) => void;
  /** Reports the installed packs once packs.json was read. */
  onPacks?: (packs: CuePack[]) => void;

  private ensureContext() {
    this.context ??= new AudioContext();
    this.context.onstatechange = () => {
      this.token = '';
      if (this.context?.state !== 'running') this.cancel();
    };
    return this.context;
  }

  private listing?: Promise<CuePack[]>;
  /** Reads packs.json once; needs no audio context, so the settings page can list the packs before any sound was unlocked. */
  listPacks(): Promise<CuePack[]> {
    this.listing ??= (async () => {
      let read = false;
      if (typeof fetch === 'function') {
        try {
          const response = await fetch(`${this.clipBase}packs.json`);
          if (response.ok) {
            const listed: unknown = await response.json();
            if (Array.isArray(listed)) { this.packs = listed.filter((item): item is CuePack => Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.label === 'string')); read = true; }
          }
        } catch { /* No pack list: fall back to device speech. */ }
      }
      // A list that could not be read (the server restarting, a network gap) is asked for again next time: a home-screen
      // app lives for days, and would otherwise use the device voice until a reload.
      if (!read) this.listing = undefined;
      this.onPacks?.(this.packs);
      return this.packs;
    })();
    return this.listing;
  }

  /** Fetches and decodes every clip once so a session never needs the network after Play (ENG-11). Failure is silent: beeps and device speech remain. */
  preload(): Promise<void> {
    const wanted = this.cuePack || this.packs[0]?.id || '';
    // The load under way, or the one done, serves while it is of the pack wanted; one that left clips missing (a fetch
    // failed) is tried again, so a short network gap does not leave the device voice in charge until a reload.
    if (this.preloading && this.preloadingFor === wanted && (this.loading || this.clipsReady || (!this.packs.length && !this.clips.size))) return this.preloading;
    this.preloadingFor = wanted;
    const run = ++this.loads;
    this.loading = true;
    this.preloading = (async () => {
      try {
        if (typeof fetch !== 'function') return;
        let context: AudioContext;
        try { context = this.ensureContext(); } catch { return; }
        await this.listPacks();
        const pack = this.packs.find(item => item.id === this.cuePack) ?? this.packs[0];
        // Clips are gathered apart and taken only if no newer load (another pack chosen meanwhile) has started since.
        const clips = new Map<CueName, AudioBuffer>();
        if (pack) await Promise.all(CUE_NAMES.map(async name => {
          try {
            const response = await fetch(`${this.clipBase}${pack.id}/${name}.mp3`);
            if (!response.ok) return;
            clips.set(name, await context.decodeAudioData(await response.arrayBuffer()));
          } catch { /* Missing or undecodable clip: this cue falls back to beeps and device speech. */ }
        }));
        if (run !== this.loads) return;
        this.loadedPack = pack?.id ?? '';
        if (this.namesPack !== this.loadedPack) { this.names.clear(); this.namesPack = this.loadedPack; }
        this.clips = clips;
        this.onClips?.(pack ? this.clipsReady : false);
      } finally { if (run === this.loads) this.loading = false; }
    })();
    return this.preloading;
  }
  /** Counts the loads started, so the one that finishes last never overwrites a newer one's clips. */
  private loads = 0;
  private loading = false;

  /**
   * The recorded clip a lane is announced with (AUD-10): its movement record's clip when the written name is what that
   * clip says, then the clip of whichever bundled record has that name (a household's own record of a bundled name has
   * an id of its own). An abbreviation is said in full, with the clip of the bundled record it stands for ("DB RDLs").
   * Any other name gets a clip of the written name itself ("Plank rows" is not read as "Renegade rows"): the packs carry
   * such text clips for every alias of a bundled record, and a name they lack falls back to the device voice.
   */
  nameKey(lane: Lane): string {
    const text = lane.spokenName ?? lane.name;
    const key = movementKey(text);
    const records = [this.resolveMovement?.(lane), lane.movement];
    const id = records.find(candidate => candidate && RECORDED.get(candidate)?.includes(key)) ?? RECORDED_TEXT.get(key);
    return id ?? (isAbbreviated(text) ? records.find(candidate => candidate && RECORDED.has(candidate)) : undefined) ?? `text/${movementSlug(text)}`;
  }

  /** Fetches and decodes the recorded names a session will announce, by clip key (see nameKey). Names the pack lacks fall back to device speech. */
  async prepareNames(keys: string[]): Promise<void> {
    if (typeof fetch !== 'function' || this.cueSource !== 'clips') return;
    await this.listPacks();
    const pack = this.packs.find(item => item.id === this.cuePack) ?? this.packs[0];
    if (!pack?.names) return;
    let context: AudioContext;
    try { context = this.ensureContext(); } catch { return; }
    if (this.namesPack !== pack.id) { this.names.clear(); this.namesPack = pack.id; }
    await Promise.all([...new Set(keys)].filter(key => !this.names.has(key)).map(async key => {
      try {
        const response = await fetch(`${this.clipBase}${pack.id}/names/${key}.mp3`);
        const buffer = response.ok ? await context.decodeAudioData(await response.arrayBuffer()) : undefined;
        // A name of a pack chosen away from meanwhile stays out: the voice of a session is one voice.
        if (buffer && this.namesPack === pack.id) this.names.set(key, buffer);
      } catch { /* No clip: the device voice reads this name. */ }
    }));
  }

  get clipsReady() { return this.clips.size === CUE_NAMES.length; }
  private get useClips() { return this.mode === 'voice' && this.cueSource === 'clips' && this.context?.state === 'running'; }

  /** When an unlock began, while its resume is pending (0 otherwise): the first cues of a Start wait for it (AUD-02). */
  private unlockingSince = 0;
  /** The resume the last unlock asked for, settled either way. */
  private resuming: Promise<void> = Promise.resolve();

  /**
   * Brings back sound that stopped mid-session (iOS suspends or interrupts the output for a call, an alarm, another
   * app's audio): any tap of the session is a gesture that may resume it. A running output is left alone, so the
   * unlock tone sounds only when the output was really gone.
   */
  revive() {
    if (this.mode === 'silent' || !this.context || this.context.state === 'running') return;
    void this.unlock();
  }

  async unlock() {
    if (this.mode === 'silent') return;
    try {
      const context = this.ensureContext();
      if (context.state !== 'running') this.unlockingSince = performance.now();
      // The output is asked for first, within the gesture, and the recordings load meanwhile: decoding needs no running
      // context, and a browser that finds no audio output (Firefox on such a machine) never answers the resume.
      const resumed = context.resume();
      this.resuming = resumed.then(() => {}, () => {});
      void this.preload();
      void this.loadHorn();
      if (this.fun) void this.loadPartyHorn();
      try { await resumed; } finally { this.unlockingSince = 0; }
      // A local oscillator unlocks the output from the user's explicit gesture, in the chosen tone (a horn's stand-in is classic).
      this.synth(context.currentTime, .035, 660, .05, TONES[isRecorded(this.tone) ? 'classic' : this.tone]);
    } catch { this.onError?.('Sound unavailable. The workout will continue visually.'); }
  }

  /**
   * Resolves once a session can sound as chosen: the output the last unlock asked for has resumed, and the recordings this
   * sound mode plays have loaded, the pack's cues, the session's names (by clip key, see nameKey) and a recorded beep tone.
   * A Start waits for it before the player opens (ENG-11, UI-25). It gives up after two seconds, so a machine without an
   * output or a server that is away holds a Start back by that much, and the device voice and the classic beep stand in.
   */
  whenReady(names: string[]): Promise<void> {
    if (this.mode === 'silent') return Promise.resolve();
    const voice = this.mode === 'voice' && this.cueSource === 'clips';
    const ready = Promise.all([this.resuming, this.loadHorn(), ...(voice ? [this.preload(), this.prepareNames(names)] : [])]);
    return new Promise(resolve => {
      const done = () => { clearTimeout(limit); resolve(); };
      const limit = setTimeout(done, START_WAIT_MS);
      void ready.then(done, done);
    });
  }

  private track(source: AudioScheduledSourceNode, ...nodes: AudioNode[]) {
    this.sources.push(source);
    this.collecting?.push(source);
    source.onended = () => { source.disconnect(); nodes.forEach(node => node.disconnect()); this.sources = this.sources.filter(item => item !== source); };
  }

  /** How long the clock should wait at a boundary so the next slot starts as a horn's blast ends; other tones need no wait. */
  /** The clock waits at a boundary while the horn blows; with no output running (suspended, interrupted) nothing blows. */
  get boundaryHoldMs(): number {
    return this.mode !== 'silent' && this.horn && this.context?.state === 'running' ? Math.round(hornSpan(.18, this.horn.duration) * 1000) : 0;
  }

  /** Fetches and decodes the chosen tone's recording once, if it has one. Failure is silent: the tone keeps falling back to the classic beep. */
  loadHorn(): Promise<void> {
    const tone = this.tone;
    if (!isRecorded(tone)) return Promise.resolve();
    return this.hornsLoading[tone] ??= (async () => {
      if (typeof fetch !== 'function') return;
      try {
        const context = this.ensureContext();
        const response = await fetch(HORNS[tone]);
        if (response.ok) this.horns[tone] = await context.decodeAudioData(await response.arrayBuffer());
      } catch { /* Missing or undecodable: classic beeps. */ }
      if (!this.horns[tone]) this.hornsLoading[tone] = undefined;
    })();
  }

  /** Fetches and decodes the party horn once. A failure is silent and the next tap tries again. */
  loadPartyHorn(): Promise<void> {
    return this.partyLoading ??= (async () => {
      if (typeof fetch !== 'function') return;
      try {
        const context = this.ensureContext();
        const response = await fetch(partyHornUrl);
        if (response.ok) this.party = await context.decodeAudioData(await response.arrayBuffer());
      } catch { /* Missing or undecodable: the button stays quiet. */ }
      if (!this.party) this.partyLoading = undefined;
    })();
  }

  /**
   * The party horn (AUD-11): a DJ air horn on a tap, at the beep volume. It is no cue: it is kept off the list of scheduled
   * sounds, so a pause, a new slot or a hidden page never cuts it short, and it touches neither the clock nor the cues. Taps in
   * a row overlap, as on a DJ's desk. Silent mode keeps it silent.
   */
  async playPartyHorn(): Promise<void> {
    if (this.mode === 'silent') return;
    try {
      const context = this.ensureContext();
      // The tap is a gesture of its own: it may be the first sound of the page.
      if (context.state !== 'running') void context.resume().catch(() => undefined);
      await this.loadPartyHorn();
      if (!this.party || context.state !== 'running') return;
      const source = context.createBufferSource();
      const volume = context.createGain();
      source.buffer = this.party;
      volume.gain.value = this.beepVolume * this.beepVolume * .7;
      source.connect(volume).connect(context.destination);
      source.start();
    } catch { /* No sound output: the session goes on. */ }
  }

  /** Schedules one beep and returns the instant it has ended, so a recorded word can follow it. */
  private beep(at: number, length: number, frequency: number): number {
    if (!this.context || this.context.state !== 'running') return at;
    if (!isRecorded(this.tone)) return this.synth(at, length, frequency, this.beepGain, TONES[this.tone]);
    if (this.horn) return this.blast(this.horn, at, hornSpan(length, this.horn.duration));
    void this.loadHorn();
    return this.synth(at, length, frequency, this.beepGain, TONES.classic);
  }

  /** Plays the start of a recorded horn for `span` seconds at the beep level, with a short fade so a cut blast does not click. */
  private blast(horn: AudioBuffer, at: number, span: number): number {
    const context = this.context!;
    const source = context.createBufferSource();
    const volume = context.createGain();
    const level = this.beepVolume * this.beepVolume * .7;
    source.buffer = horn;
    volume.gain.setValueAtTime(level, at);
    if (span < horn.duration) {
      volume.gain.setValueAtTime(level, at + span - .04);
      volume.gain.linearRampToValueAtTime(0, at + span);
    }
    source.connect(volume).connect(context.destination);
    source.start(at);
    source.stop(at + span + .01);
    this.track(source, volume);
    return at + span + .02;
  }

  /** A synthesised beep in the given tone. */
  private synth(at: number, length: number, frequency: number, gain: number, tone: Tone): number {
    if (!this.context || this.context.state !== 'running') return at;
    length = Math.min(length * tone.tail, tone.hold ?? Infinity);
    const source = this.context.createOscillator();
    const volume = this.context.createGain();
    source.type = tone.wave;
    source.frequency.value = tone.fixed ?? frequency * tone.pitch;
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(gain * tone.gain, at + .006);
    // A held tone stays at full level and cuts off; the others decay from the start.
    if (tone.hold) volume.gain.setValueAtTime(gain * tone.gain, at + length - .01);
    volume.gain.exponentialRampToValueAtTime(.001, at + length);
    source.connect(volume).connect(this.context.destination);
    source.start(at);
    source.stop(at + length + .02);
    this.track(source, volume);
    return at + length + .02;
  }

  /** Plays a decoded buffer at an exact AudioContext time and returns when it ends. */
  private play(buffer: AudioBuffer, at: number): number {
    const source = this.context!.createBufferSource();
    const volume = this.context!.createGain();
    source.buffer = buffer;
    volume.gain.value = this.volume;
    source.connect(volume).connect(this.context!.destination);
    source.start(at);
    this.track(source, volume);
    return at + (buffer.duration || .6);
  }

  /** Plays a pre-rendered clip at an exact AudioContext time. Returns false when the clip is unavailable. */
  private clip(name: CueName, at: number): boolean {
    const buffer = this.clips.get(name);
    if (!buffer || !this.context || this.context.state !== 'running') return false;
    this.play(buffer, at);
    return true;
  }

  /**
   * Stops what is scheduled. With `letRing`, used when the session simply moves on, a boundary beep that has already
   * sounded keeps playing with its word: the next slot starts on that very beep, which would otherwise be cut off.
   */
  cancel(letRing = false) {
    const keep = letRing && this.ringing && this.context && this.ringing.at <= this.context.currentTime + .05 ? new Set(this.ringing.sources) : undefined;
    for (const source of this.sources) if (!keep?.has(source)) { try { source.stop(); } catch { /* Already ended. */ } }
    this.sources = keep ? this.sources.filter(source => keep.has(source)) : [];
    if (!keep) this.ringing = undefined;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    this.preview = undefined;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    this.token = '';
  }

  reset() { this.cancel(); this.spoken.clear(); }

  /** The language of the chosen pack's voice (`en_GB-alan-medium` → en-GB), so a device-voice fallback stays in English. */
  private get speechLang(): string {
    const voice = this.packs.find(item => item.id === (this.loadedPack || this.cuePack))?.voice ?? '';
    return /^en[_-]US/i.test(voice) ? 'en-US' : 'en-GB';
  }

  /** Device speech cannot be scheduled on the audio clock, so a later start waits on a timer. */
  private speakAt(text: string, at: number) {
    const wait = at - (this.context?.currentTime ?? 0);
    if (wait <= .05) { this.speak(text); return; }
    this.timers.push(setTimeout(() => this.speak(text), wait * 1000));
  }

  speak(text: string) {
    if (this.mode !== 'voice' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const lang = this.speechLang;
    utterance.lang = lang;
    const voice = pickDefaultVoice(window.speechSynthesis.getVoices(), lang) ?? pickDefaultVoice(window.speechSynthesis.getVoices());
    if (voice) utterance.voice = voice;
    utterance.volume = this.volume;
    // `not-allowed` is a browser refusing speech before any tap of the page: no fault of the voice, and the next tap allows it.
    utterance.onerror = event => { if (!['interrupted', 'canceled', 'not-allowed'].includes(event.error)) this.onError?.('Voice unavailable. Local beeps are still enabled.'); };
    window.speechSynthesis.speak(utterance);
  }

  /** A fixed cue: the clip when available, otherwise device speech. */
  private cue(name: CueName, text: string, at = this.context?.currentTime ?? 0) {
    if (this.useClips && this.clip(name, at)) return;
    this.speak(text);
  }

  /**
   * A pair whose two lanes would be said alike is told once, as "Both" (AUD-04): the same words, whatever the case or the
   * punctuation. Loads, targets and notes are not spoken, so they may differ.
   */
  private static shared(assignment: Assignment): boolean {
    return assignment.B !== undefined && movementKey(spokenText(assignment.A)) === movementKey(spokenText(assignment.B));
  }

  private static assignmentText(assignment: Assignment): string {
    if (!assignment.B) return `${spokenText(assignment.A)}.`;
    return WorkoutAudio.shared(assignment) ? `Both, ${spokenText(assignment.A)}.` : `A, ${spokenText(assignment.A)}. B, ${spokenText(assignment.B)}.`;
  }

  /**
   * Says who does what. With a recorded pack: the lead clips, then "A", the movement, "B", the movement, as clips in
   * sequence when the pack has every name; otherwise the device voice reads the names after the lead clips.
   * Without a pack the device voice says everything, lead text included. A pair with the same movement hears "Both"
   * and the movement once.
   */
  private announce(assignment: Assignment, leadText: string, leadClips: CueName[] = [], at = this.context?.currentTime ?? 0): 'clips' | 'mixed' | 'speech' {
    if (this.nameless) {
      if (this.useClips && this.clipsReady) { this.playAll(this.leadOf(leadClips), at); return 'clips'; }
      if (leadText) this.speakAt(leadText, at);
      return 'speech';
    }
    if (this.useClips && this.clipsReady) {
      const names = this.namesOf(assignment);
      const time = this.playAll(this.leadOf(leadClips), at);
      if (names) { this.playAll(names, time); return 'clips'; }
      this.speakAt(WorkoutAudio.assignmentText(assignment), time);
      return 'mixed';
    }
    this.speakAt(`${leadText} ${WorkoutAudio.assignmentText(assignment)}`.trim(), at);
    return 'speech';
  }

  /** The lead words of an announcement as clips, each with the pause after it. */
  private leadOf(leadClips: CueName[]): Spoken[] { return leadClips.map(name => ({ buffer: this.clips.get(name)!, gap: .1 })); }

  /** Who does what as clips ("A", the movement, "B", the movement, or "Both" and the movement), or nothing when the pack lacks one of the names. */
  private namesOf(assignment: Assignment): Spoken[] | undefined {
    const lanes: [CueName | undefined, Lane][] = !assignment.B ? [[undefined, assignment.A]] : WorkoutAudio.shared(assignment) ? [['both', assignment.A]] : [['a', assignment.A], ['b', assignment.B]];
    const sequence: Spoken[] = [];
    for (const [athlete, lane] of lanes) {
      const buffer = this.names.get(this.nameKey(lane));
      if (!buffer) return undefined;
      if (athlete) sequence.push({ buffer: this.clips.get(athlete)!, gap: .08 });
      sequence.push({ buffer, gap: .08 });
    }
    return sequence;
  }

  /** Plays clips one after the other from `at` and returns the instant the next one would start. */
  private playAll(sequence: Spoken[], at: number): number {
    let time = at;
    for (const { buffer, gap } of sequence) time = this.play(buffer, time) + gap;
    return time;
  }

  /** What the tests announce: a pair's stations, as a session says them. */
  private static readonly sample: Assignment = { A: { name: 'Row', movement: 'row' }, B: { name: 'Kettlebell swings', movement: 'kettlebell-swing' } };

  /** Unlocks the sound and decodes what the sample announcement needs. */
  private async prepareSample() {
    await this.unlock();
    await this.preload();
    // The same resolution as a session, so a hidden or replaced movement is prepared under the id that will be announced.
    await this.prepareNames([WorkoutAudio.sample.A, WorkoutAudio.sample.B!].map(lane => this.nameKey(lane)));
    if ('speechSynthesis' in window) window.speechSynthesis.getVoices();
  }

  /** The sample announcement in the chosen voice, from `at` on the audio clock. */
  private saySample(at: number) {
    this.nameless = false; // The sample always names its stations, also right after a quick timer.
    const result = this.announce(WorkoutAudio.sample, 'Ready to train.', ['get-ready'], at);
    if (result === 'mixed') this.onError?.('The movement names were read by the device voice: their recordings could not be loaded. Reload the page and try again, or pick another voice.');
  }

  /** The countdown and a Go from `at`, and the instant the Go has ended. */
  private countdown(at: number): number {
    for (const step of [0, 1, 2]) this.beep(at + step * .4, .08, 620);
    return this.beep(at + 1.2, .18, 880);
  }

  /** The chosen voice alone, so it can be judged without the beeps. */
  async testVoice() {
    await this.prepareSample();
    this.saySample((this.context?.currentTime ?? 0) + .1);
  }

  /** The countdown and a Go, as beeps only, so the tone and level can be judged without the voice. */
  async testBeeps() {
    await this.unlock();
    if (!this.context || this.mode === 'silent') return;
    await this.loadHorn();
    this.countdown(this.context.currentTime + .1);
  }

  /** Both, as a session sounds: the countdown with its Go, then the chosen voice. */
  async test() {
    await this.prepareSample();
    await this.loadHorn();
    const start = (this.context?.currentTime ?? 0) + .1;
    this.saySample((this.context && this.mode !== 'silent' ? this.countdown(start) : start) + .25);
  }

  private lastTurn?: { key: string; number: number };
  private lastAcks = '';
  private lastEnded?: { occurrenceId: string; manual: boolean; status: string };

  /** `nameless` comes with every update, so the very first cue of a quick timer already leaves the names out (UI-30). */
  update(projection: Projection, clocks: ClockValues, nameless = false) {
    this.nameless = nameless;
    const token = `${projection.sessionId}:${projection.occurrenceId}:${projection.status}:${projection.clockScope}:${projection.nudges}`;
    // Start dispatches in the same gesture as the unlock, before the context has resumed: scheduling then would fall back to the
    // device voice for "Get ready" and skip the prep countdown. The next frame after the resume schedules everything on the clips.
    if (this.token !== token && this.mode !== 'silent' && this.unlockingSince && this.context?.state !== 'running' && performance.now() - this.unlockingSince < START_WAIT_MS) return;
    const clips = this.useClips && this.clipsReady;
    if (this.token === token) {
      this.acknowledgementCue(projection, clocks);
      // Device-voice countdown is spoken late, as each second arrives; clips were scheduled ahead at the token change.
      if (clips || projection.clockScope === 'elapsed') return;
      const count = Math.ceil(clocks.remainingMs / 1000);
      const cue = `${token}:countdown:${count}`;
      if (this.mode === 'voice' && ['running', 'preparing'].includes(projection.status) && count >= 1 && count <= 3 && !this.spoken.has(cue)) {
        this.spoken.add(cue);
        this.speak(String(count));
      }
      return;
    }
    // Kept apart from the token, which an interruption of the output blanks: Resume is still said after one.
    const wasPaused = this.pausedIn === projection.sessionId;
    this.pausedIn = projection.status === 'paused' ? projection.sessionId : '';
    const previous = this.lastEnded;
    this.lastEnded = { occurrenceId: projection.occurrenceId.replace(/\/turn:\d+$/, ''), manual: projection.timing === 'manual' && !projection.tasks, status: projection.status };
    this.cancel(['running', 'preparing'].includes(projection.status));
    // The boundary that started this slot, if it is still ringing; read before this slot schedules its own.
    const audioNow = this.context?.currentTime ?? 0;
    const ringing = this.ringing && this.ringing.at <= audioNow + .05 && this.ringing.end > audioNow ? this.ringing : undefined;
    this.token = token;
    this.lastAcks = `${projection.acks.A}${projection.acks.B}${projection.acks.team}`;
    if (this.mode === 'silent') return;
    const terminal = ['completed', 'aborted'].includes(projection.status);
    if (terminal) {
      if (projection.status === 'completed') {
        const end = this.context ? this.beep(this.context.currentTime + .01, .35, 1047) : 0;
        this.cue('complete', 'Workout complete. Well done.', end + .05);
      } else this.cue('ended', 'Workout ended.');
      return;
    }
    // Said once, when the user pauses a moving session: not again for a nudge or a step while paused, not for the pause
    // of a hidden page nobody hears, and not for a restored session, where no tap has allowed the device voice yet.
    if (projection.status === 'paused') { if (!wasPaused && projection.pauseReason === 'user') this.cue('paused', 'Paused.'); return; }
    if (!['running', 'preparing'].includes(projection.status)) return;
    if (wasPaused) this.cue('resume', 'Resume.');
    // A handoff: the Switch cue names the incoming athlete.
    const turnKey = `${projection.sessionId}:${projection.current.id}:${projection.index}`;
    const switched = projection.turn !== undefined && this.lastTurn?.key === turnKey && projection.turn.number > this.lastTurn.number;
    this.lastTurn = projection.turn ? { key: turnKey, number: projection.turn.number } : undefined;
    if (switched && !wasPaused) {
      const incoming: CueName = projection.turn!.athlete === 'A' ? 'a' : 'b';
      if (clips && this.clips.has('switch') && this.clips.has(incoming)) this.play(this.clips.get(incoming)!, this.play(this.clips.get('switch')!, this.context!.currentTime) + .1);
      else this.speak(`Switch. ${projection.turn!.athlete}.`);
    }
    const scheduled = this.scheduleBoundary(projection, clocks, clips);
    this.schedulePreview(projection, clocks, wasPaused);
    const cueId = `${projection.sessionId}:${projection.occurrenceId}`;
    if (this.spoken.has(cueId)) return;
    this.spoken.add(cueId);
    const sameOccurrence = previous?.occurrenceId === this.lastEnded.occurrenceId;
    const assignment = projection.status === 'preparing' ? projection.current.assignments : projection.current.phase !== 'work' ? projection.nextWork?.assignments : undefined;
    if (assignment && (clocks.remainingMs > SHORT_REST_MS || projection.clockScope === 'elapsed')) {
      const lead = projection.status === 'preparing' ? 'get-ready' : 'rest';
      // A boundary still ringing goes first; when it already said the lead word, the names follow it without a second one.
      this.announce(assignment, ringing?.word === lead ? '' : lead === 'get-ready' ? 'Get ready.' : 'Rest.', ringing?.word === lead ? [] : [lead], ringing ? ringing.end + .1 : audioNow);
      return;
    }
    if (projection.status !== 'running' || clocks.slotMs >= 1000 || wasPaused || switched || sameOccurrence) return;
    // A fresh start that no scheduled boundary announced: after a Done, a Ready gate, or into a manual task.
    const announced = previous === undefined || (!previous.manual && previous.status !== 'awaitingReady' && previous.status !== 'ready');
    if (previous?.manual && this.context?.state === 'running') this.beep(this.context.currentTime + .01, .06, 740); // The Done that ended the last task.
    if (projection.current.phase !== 'work') { if (!announced) this.cue('rest', 'Rest.'); return; }
    if (!announced || projection.timing === 'manual') {
      // The boundary that started this task may already be saying Go: then the names follow it, without a second Go.
      const saidGo = ringing?.word === 'go';
      if (!saidGo) this.cue('go', 'Go.');
      if (projection.timing === 'manual' && !projection.tasks && projection.current.assignments) this.announce(projection.current.assignments, '', [], saidGo ? ringing!.end + .1 : audioNow + .7);
    }
    if (projection.interval && projection.interval.index === projection.interval.count) this.cue('last-interval', 'Last interval.', (this.context?.currentTime ?? 0) + 1);
    void scheduled;
  }

  /**
   * Schedules the 3-2-1 countdown and the boundary cue on the audio clock for slot, interval, turn and cap scopes. The beep
   * always marks the exact instant (AUD-07); with a recorded voice the spoken number or word follows the beep.
   */
  private scheduleBoundary(projection: Projection, clocks: ClockValues, clips: boolean): boolean {
    if (this.context?.state !== 'running' || projection.clockScope === 'elapsed') return false;
    const audioNow = this.context.currentTime;
    // A clock still waiting at the last boundary starts counting only after the wait.
    const secondsLeft = (clocks.remainingMs + (clocks.holdMs ?? 0)) / 1000;
    // Only schedule cues that are still in the future. Missed numbers are dropped (AUD-06).
    for (const seconds of [3, 2, 1] as const) if (secondsLeft > seconds + .05) {
      const end = this.beep(audioNow + secondsLeft - seconds, .08, 620);
      if (clips) this.clip(COUNTDOWN[seconds], end);
    }
    if (secondsLeft <= .03) return false;
    let boundary: CueName | undefined;
    if (projection.clockScope === 'turn') boundary = 'switch';
    else {
      // What the boundary announces: work, rest, or nothing when a manual Ready gate or the end follows.
      const nextIsWork = projection.status === 'preparing' || projection.current.phase !== 'work' || projection.restBeforeNextMs === 0;
      const gateFollows = projection.nextWork !== undefined && projection.nextWork.sectionIndex !== projection.current.sectionIndex && projection.section.transitionAfter === 'manualReady' && (projection.current.phase === 'work' ? projection.restBeforeNextMs === 0 : true);
      const last = projection.nextWork === undefined && projection.current.phase === 'work';
      boundary = last || gateFollows ? undefined : nextIsWork ? 'go' : 'rest';
    }
    this.collecting = [];
    const end = this.beep(audioNow + secondsLeft, .18, 880);
    const word = clips && boundary && this.clip(boundary, end) ? boundary : undefined;
    this.ringing = { at: audioNow + secondsLeft, end: word ? end + (this.clips.get(word)!.duration || .6) : end, word, sources: this.collecting };
    this.collecting = undefined;
    return true;
  }

  /**
   * What the preview before the countdown names (AUD-03), if this slot has one. A timed movement names what follows it
   * straight away, or after a rest too short to carry the names itself; a long rest says again what it said at its start.
   * Nothing is named where nothing follows by itself (the end of the workout, a Ready gate), in a movement ended by Done or
   * an interval, whose end is not known or not a movement's, and before a block, which has no one movement to name.
   */
  private previewOf(projection: Projection, clocks: ClockValues): Assignment | undefined {
    if (!this.previewNext || this.nameless || this.mode !== 'voice' || projection.status !== 'running' || (projection.clockScope !== 'slot' && projection.clockScope !== 'interval')) return undefined;
    if (projection.current.phase === 'work') return this.nextToSay(projection);
    const next = projection.nextWork;
    if (!next?.assignments || clocks.durationMs < LONG_REST_MS) return undefined;
    return next.sectionIndex !== projection.current.sectionIndex && projection.section.transitionAfter === 'manualReady' ? undefined : next.assignments;
  }

  /**
   * What "Next." would name after the work under way: the movement it leads straight into (straightAfter), unless that
   * is said like the one under way, with another target or load at most, which the voice does not say.
   */
  private nextToSay(projection: Projection): Assignment | undefined {
    const next = straightAfter(projection)?.assignments, now = projection.current.assignments;
    if (!next || !now) return next;
    const said = (lane?: Lane) => lane ? movementKey(spokenText(lane)) : '';
    return said(next.A) === said(now.A) && said(next.B) === said(now.B) ? undefined : next;
  }

  /** The preview scheduled for the work under way, so that an early Done, which says it at once, can take it back. */
  private preview?: { occurrenceId: string; at: number; sources: AudioScheduledSourceNode[]; timers: ReturnType<typeof setTimeout>[] };
  /** The interval whose next movement was already said after its Done: the countdown gets no second one. */
  private previewSaidIn = '';
  private cancelPreview() {
    const preview = this.preview;
    if (!preview) return;
    for (const source of preview.sources) { try { source.stop(); } catch { /* Already ended. */ } }
    for (const timer of preview.timers) clearTimeout(timer);
    this.sources = this.sources.filter(source => !preview.sources.includes(source));
    this.timers = this.timers.filter(timer => !preview.timers.includes(timer));
    this.preview = undefined;
  }

  /**
   * Schedules "Next." and who does what so that it ends a second before the "three" (AUD-03). It is the lowest of the
   * spoken cues (AUD-05): it never moves the countdown, and where the slot leaves no room for it after its own first
   * seconds, or its start has passed (a late resume, a nudge), it is left out rather than said late. Recorded clips are
   * measured, so the gap is exact; the device voice starts at a fixed lead, and its spoken countdown cuts off what is left.
   * Called with every reschedule, so a pause, a nudge or a recovery places it anew like the countdown.
   */
  private schedulePreview(projection: Projection, clocks: ClockValues, wasPaused: boolean) {
    const assignment = this.previewOf(projection, clocks);
    if (!assignment || this.context?.state !== 'running' || this.previewSaidIn === `${projection.sessionId}:${projection.occurrenceId}`) return;
    const audioNow = this.context.currentTime;
    const secondsLeft = (clocks.remainingMs + (clocks.holdMs ?? 0)) / 1000;
    const recorded = this.useClips && this.clipsReady;
    const names = recorded ? this.namesOf(assignment) : undefined;
    const lead = recorded ? this.leadOf(['next']) : [];
    const length = names ? [...lead, ...names].reduce((sum, { buffer, gap }) => sum + (buffer.duration || .6) + gap, 0) : PREVIEW_SPEECH[assignment.B && !WorkoutAudio.shared(assignment) ? 'two' : 'one'];
    const start = audioNow + secondsLeft - 3 - PREVIEW_GAP - length;
    // After the slot's own opening, after a Resume just said, and never in the past.
    const earliest = Math.max(audioNow + ((clocks.holdMs ?? 0) - clocks.slotMs) / 1000 + PREVIEW_CLEAR, audioNow + (wasPaused ? 1.2 : .1));
    if (start < earliest) return;
    const timersBefore = this.timers.length;
    this.collecting = [];
    if (names) this.playAll(names, this.playAll(lead, start));
    else if (recorded) this.speakAt(WorkoutAudio.assignmentText(assignment), this.playAll(lead, start));
    else this.speakAt(`Next. ${WorkoutAudio.assignmentText(assignment)}`, start);
    this.preview = { occurrenceId: projection.occurrenceId, at: start, sources: this.collecting, timers: this.timers.slice(timersBefore) };
    this.collecting = undefined;
  }

  /** A short confirmation when a Done lands; a partial both-done tells the pair who is waiting (device voice only). */
  private acknowledgementCue(projection: Projection, clocks: ClockValues) {
    const acks = `${projection.acks.A}${projection.acks.B}${projection.acks.team}`;
    if (acks === this.lastAcks) return;
    this.lastAcks = acks;
    if (this.mode === 'silent' || projection.status !== 'running') return;
    if (this.context?.state === 'running') this.beep(this.context.currentTime + .01, .06, 740);
    const partial = (projection.acks.A !== projection.acks.B) && !projection.acks.team;
    if (partial) this.cue(projection.acks.A ? 'a-waiting' : 'b-waiting', projection.acks.A ? 'A done. Waiting for B.' : 'B done. Waiting for A.', (this.context?.currentTime ?? 0) + .15);
    // An early EMOM Done previews the next interval at once, while there is time to hear it, in place of the preview
    // scheduled before the countdown. Where that one has begun already, it stands and nothing is said twice.
    const next = projection.timing === 'interval' && !partial && this.previewNext && !this.nameless ? this.nextToSay(projection) : undefined;
    const now = this.context?.currentTime ?? 0;
    if (!next || clocks.remainingMs <= SHORT_REST_MS || (this.preview && this.preview.at <= now)) return;
    this.cancelPreview();
    this.previewSaidIn = `${projection.sessionId}:${projection.occurrenceId}`;
    this.announce(next, 'Next.', ['next'], now + .2);
  }
}
