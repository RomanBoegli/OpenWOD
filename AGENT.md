# Home Workout Player System Requirements and Implementation Plan

Version 1.34 · 21 December 2026 · Desktop-first development, portable workout sharing, and two deployment shapes

Build a self-hosted responsive web application for collecting, composing, sharing, and performing home workouts, especially solo and partner CrossFit-style and HYROX-style sessions. Initial development and UX review take place in desktop Safari and Firefox, including a Safari window occupying approximately half a monitor. The same application adapts to iPad, iPhone, and other narrow viewports. A shared iPad placed approximately two metres away remains an intended workout display. The app combines a reusable workout library with an execution engine, a context-sensitive player, a perimeter timer, and spoken cues.

The core interaction is synchronised workout content: the execution engine identifies the relevant row, athlete assignments, or exercise block; the player highlights and presents that content with what comes next. Repeated execution revisits the same content with a new round context. Timers must never invent progress through repetitions or distance-based work.
Deployment is a product requirement, in two shapes built from the same sources.
The household shape is a GitHub repository deployable through Portainer using its root Compose file, a prebuilt application image, and persistent SQLite storage.
The static shape, delivered in version 1.2.0 (DEP-15 to DEP-17), is the same build served as a static site from GitHub Pages or any web root, with the library kept in the browser.

**Reading guide for implementers.** Sections 5–14 are normative; section 11 holds the architecture choices, section 15 where things stand today, and section 16 the open risks. The fixture in section 6.4 is the first executable test. Where an architecture note says SHOULD or MAY, the behaviour it protects remains mandatory; only the technique is optional.

# 1 Purpose and requirement conventions

This specification defines observable behaviour, data semantics, operating constraints, acceptance tests, and an implementation sequence. It is sufficient to begin implementation without choosing a product name or creating a full design system first.

**SHALL** identifies a mandatory requirement for its release priority. **SHOULD** identifies a preferred implementation or usability target with a documented reason required for deviation. Architectural suggestions are explicitly separated from behavioural requirements.

| Priority | Meaning |
| - | - |
| P0 | Required for the first dependable household release. |
| P1 | Follow-up improvements after P0 passes acceptance. |
| P2 | Possible future scope; not a commitment for the first release. |

Requirements carry stable IDs. Changes should preserve IDs, record the reason, and update associated acceptance fixtures. All unmarked normative requirements are P0. Numerical limits and UI defaults below are proposed product decisions, not facts about the users' hardware.

The complete P0 scope is the dependable first release. Section 15 records what is delivered and what is deferred by decision.

Success means the couple can create a workout once, select it on the iPad, press Play, and complete a timed partner session without touching the screen again. Completion-driven formats require only meaningful actions such as Switch, Done, or Finish.

# 2 Scope and product defaults

## 2.1 Included in the first release

- A shared household movement and workout library, plus named collections of workouts.

- The athletes of the household, with or without a login, mapped to stable A and B positions at session start (LIB-10, UI-36).

- Structured workouts containing sections, ordered activities, repeat blocks, timed work, rest, and completion-driven work.

- Timed circuits, Tabata-style presets, AMRAP, EMOM and configurable every-N intervals, For Time, chippers, fixed rep ladders, partner circuits, and you-go-I-go.

- HYROX-style run/station sequences, using manual completion for distances and repetitions.

- A distance-readable workout player, optional contextual list view, audio cues, and an animated screen-edge timer.

- Basic session results, local interruption recovery, portable YAML workout and pack import/export, and server backup/restore. One workout per file is a first-class sharing workflow.

- GitHub Actions image publishing, Docker Compose, and Portainer Community Edition deployment on Docker Standalone.

## 2.2 Explicitly deferred

P1: richer progress comparisons, reusable section templates, calendar scheduling and configurable language packs.

P2: independent athlete timelines, live synchronisation across multiple devices, wearables, equipment sensors, automatic rep detection, voice commands, workout generation by AI (a local rule-based generator is planned under BLD-13, section 15), a hosted public workout directory or social sharing service, leaderboards, nutrition tracking, and official competition scoring. Sharing portable workout files between installations is P0 and requires no public service.

P0 is one authoritative player device per session. Two profiles do not imply two independently running timers. A phone as a remote (ENG-16, delivered in 1.9.0) keeps to that: it sends commands to the one device that runs the session and is no second timer. A simple household application does not require microservices or a database server.
Ideas beyond this scope are tracked as GitHub issues with the `enhancement` label, not in this file.

## 2.3 Defaults that permit implementation now

| Decision | Baseline |
| - | - |
| Interface and speech | English; kg or lb, metres, kilometres, and machine calories. |
| Athlete identities | A and B are session roles. With athletes in the household (LIB-10) a lane is named by the athlete picked for it (UI-36), and a lane nobody is picked for by the editable name of the settings. A stays left, B stays right. |
| Access | One shared library per household. With the admin variables set (DEP-20) every device signs in as a member of the household (NFR-09, API-04), and without them the server runs open for a trusted home network. Athlete profiles are not security boundaries and are separate from the accounts. |
| Display | Responsive web app; desktop Safari/Firefox and half-width windows first for UX review, with tablet and phone reflow from the start. A dark and a light theme, both high-contrast. |
| Timer perimeter | Remaining time drains clockwise from a full border to empty. |
| Prep | One configurable 10-second countdown before starting; excluded from workout score. |
| Section boundaries | Manual Ready by default; explicit automatic continuation permitted. |
| Hidden app | Auto-pause at visibility loss when detected; return requires Resume. |
| Interrupted reload | Recover paused from the last durable local checkpoint; no automatic wall-time catch-up. |
| Deployment | One application container, SQLite in a named Docker volume, one replica. |
| HTTPS | Trusted HTTPS for the intended iPad experience, through an existing reverse proxy or served by the container itself (DEP-18). |

Validate layout and interactions first in desktop browsers and resized windows. Later real-device smoke tests cover touch, audio, wake lock, safe areas, and performance; physical iPad availability SHALL NOT block initial engineering or editor work.

# 3 Users and primary workflows

**Workout author:** creates and edits workouts on a desktop or tablet, checks timing, assigns athlete tasks, and organises programs.

**Performing athletes:** select a saved workout, review equipment and scaling, map A/B, test audio, and start. During training they need the current task, target, phase, time, and next task at a glance.

**Household administrator:** deploys and updates the stack, manages access, exports data, and restores backups. One person may fulfil all roles.

| Use case | Expected flow |
| - | - |
| Reuse a workout | Library → Start on the card or on the workout's page, which begins the session with that tap (UI-25). |
| Build a circuit | Add activities → set work and transition time → set repeats and round rest → inspect expanded preview → save. |
| Train in pairs | Assign A/B tasks per slot → preserve lane positions → automatically change tasks at timed boundaries. |
| AMRAP | Display the active exercise block and cap; optionally count rounds; finish at the cap. |
| You-go-I-go | Show the active athlete and task; Switch records a completed turn; the other athlete becomes active. |
| HYROX-style session | Alternate run and station tasks; Done records a split and advances; no distance completion is inferred. |
| Recover interruption | Show recovered workout, current position, and elapsed time; Resume or end as Aborted with Interrupted flagged. |
| Share a WOD | Workout's page → Export → send the `.wod.yaml` file through an existing channel. |
| Receive a WOD | Library → Import → select file → review workout and conflicts → import a local copy → preview/play. |
| Share a collection | Library → export the selected workouts or a collection → send one `.wods.yaml` pack. The recipient imports without setting up catalogue records. |
| Deploy | Portainer reads Compose from GitHub, pulls the image, creates storage, and starts a healthy service. |

# 4 Domain vocabulary and workout semantics

AMRAP means completing as many rounds and/or repetitions as possible within a fixed duration. EMOM starts prescribed work at each minute boundary. A chipper is an ordered list completed in sequence. These terms follow CrossFit's glossary; they do not imply that software can observe physical completion. [S1]

HYROX combines eight 1 km runs with eight intervening functional stations. The app shall support that structural pattern and editable training variations. An official race template, if supplied later, must identify its season/division and source; training substitutions must remain visibly labelled as custom. The engine shall not hard-code race weights or act as an official judge. [S2]

| Format | Clock and completion | Player behaviour |
| - | - | - |
| Timed circuit | Each work/rest slot has a duration; sequence advances automatically. | Current task or paired row, countdown, next task. |
| Tabata-style | Preset work/rest repetitions, editable by the user. | Same engine as a timed circuit; trailing rest is explicit. |
| AMRAP | Fixed block cap; physical exercise progression is unknown. | Whole relevant block, remaining time, optional reported rounds/reps. |
| EMOM or every-N | Fixed interval boundaries, independent of whether reps were completed. | Current assignment, interval remaining, interval/round position, next assignment. |
| For Time | Count-up; athlete completion or an optional cap ends the block. | Relevant task/list, elapsed time, manual Done/Finish, optional cap remaining. |
| Chipper | For Time with an ordered sequence; manual completion marks each task. | Current and next tasks or a compact list. |
| Fixed ladder | Explicit per-round rep targets, such as 21/15/9. | Current round's actual targets; no duration inferred from rep counts. |
| You-go-I-go | Shared cap/count-up or optional fixed turn durations; declared handoff rule. | Active athlete, work unit, other athlete's rest/task, Switch. |
| Parallel pair | Both assignments occur within one shared slot or completion barrier. | Stable A/B lanes, one shared clock, explicit completion rule. |
| Run/station sequence | Usually count-up with manually acknowledged distances and reps. | Current run/station, target, next station, total elapsed and optional split. |
| Strength or skill | Manual set completion, optionally followed by timed rest. | Movement, load, reps, set number; no inferred lifting tempo. |

A **round** repeats a set of movements. An **interval** is a scheduled time window. A **turn** is one athlete's work unit before handoff. An **exercise** is a movement definition. An **activity** is its prescription in this workout. A **section** groups work such as warm-up, strength, conditioning, or cooldown. Labels must not use these words interchangeably.
The interface calls a section a block, while the code and the file format keep `section`.

# 5 Functional requirements for authoring and the library

## 5.1 Library and programs

**LIB-01** The system SHALL create, read, update, duplicate, archive, and search workouts. A workout includes a stable ID, title, optional description/source URL, tags, equipment, structured content, revision, and timestamps. Archive preserves history; destructive deletion requires confirmation.

**LIB-02** The system SHALL maintain an editable movement catalogue with name, optional short display name, spoken name, equipment, and notes. Custom movements require no external service. Editing a catalogue entry SHALL NOT rewrite an existing workout prescription or completed session.

**LIB-03** A program SHALL be a named, ordered collection of workout references with optional notes. Removing a workout from a program SHALL NOT delete it. Calendar scheduling and automatic progression are P1.

**LIB-04** Search SHALL cover titles, tags, and movement names. Filters SHALL include solo/pair, format, and equipment. The library SHALL distinguish exact duration, capped duration, and unknown/estimated duration.

**LIB-05** Starting a session SHALL create an immutable snapshot of the selected workout revision and athlete overrides. Subsequent edits affect future sessions only.
Since 1.10.0 the start also fixes who trains, the athletes on lane A and lane B (ENG-17).

**LIB-06** Authors SHALL be master data like equipment and movements: Settings lists the authors library workouts name, with how many workouts each, and SHALL offer New, Rename, Merge and Delete, with Undo for merges and Restore for deletions. Renames and merges map every spelling to the one kept, and a deleted author is no longer shown. The library SHALL apply this in the workout pages, the search (typo-tolerant, like titles and movements), an Author filter and the editor, whose author field SHALL suggest known authors as the user types and nudge a near-duplicate spelling. Workout files SHALL keep their own text (LIB-02), and saving an edited workout stores the kept spelling.

**LIB-07** The library SHALL offer the sort Recently added: saved workouts by the date they joined the library, newest first, a workout still waiting for the server counting as the newest, and bundled workouts, which carry no date, after them by title. An edit keeps the date.

**LIB-08** Equipment names SHALL be shown in Title Case ("Pull-Up Bar", "Treadmill or Running Route") wherever they appear, whatever case a file, an earlier version or a keyboard wrote them in. A part with a capital of its own ("SkiErg", "GHD") SHALL stay as written. A stored workout keeps its text, a merge or rename SHALL store the Title Case spelling, and what a household ticked as its own equipment SHALL follow the name's loose identity, not its spelling.

**LIB-09** The library SHALL offer a quick timer, its most prominent action: a plain clock of one of four kinds, set with a few numbers on a page of its own (`#/timer`).
Tabata takes rounds, work and rest, EMOM an interval and its rounds, AMRAP a time, and For Time an optional cap, each with the countdown before it.
The timer plays in the normal training view (UI-30) as an ordinary solo workout under the reserved id `quick-timer`, built from those numbers and never written to the library: no backend stores a workout of that id, and an imported workout that carries it gets another.
The numbers last set are kept in the browser, each kind its own, so the page opens where it was left.
A finished timer is logged like any session, under a title that carries its numbers ("Tabata: 8 × 0:20 / 0:10"), and Repeat in the Logbook plays it again.
A reload of its player restores an interrupted timer (ENG-12), and Start on the timer's page plays the numbers just set instead.

**LIB-10** The household SHALL keep its athletes: the people who train, each with a name and whose loads they are shown, the men's or the women's.
An athlete needs no login, and the static shape, which has none, keeps athletes all the same.
With no athlete at all the app SHALL behave as it did before athletes: the lanes read by the names of the settings, no lineup shows, and a session names nobody.
Removing an athlete SHALL archive them: gone from every picker, still named on their sessions, and restorable.
An athlete SHALL be changed by small operations that can each be repeated without harm (create, rename, set loads, archive and restore, set and clear a level, add and remove a max), never by writing the whole record, so two devices that change the same athlete never overwrite each other.
An operation made while the household cannot be reached, or asks for a sign-in first, SHALL show at once, wait on the device, and go up in the order it was made (DAT-16).
On a server with a login an account links to at most one athlete and an athlete to at most one account, set in Settings → Members as Trains as: a new athlete of the member's name, an existing one, or nobody.
A household keeps up to 100 athletes, removed ones included, and a name has up to 40 characters.

**LIB-11** An athlete SHALL keep a load level per movement and dated one-rep maxes, and a load SHALL read by them for whoever is on its lane.
A load written with levels shows the level the lane's athlete chose for that movement as one weight, or the nearest level the load has, the lighter of two equally near.
A tap on that weight shows the other levels, and choosing one is remembered for that athlete and that movement. Without a choice every level shows as written, and a tap on one chooses it.
A load written as a percentage of a one-rep max shows as a weight once the athlete has a max for that movement: the nearest 2.5 kg or 5 lb, with the percentage beside it. Without a max the percentage shows.
A max belongs to its own movement: a variant never reads the max of its family.
Each max has a weight and the day it was lifted. The one dated last is the current one, and the earlier ones are kept.
A level and a max name their movement by its catalogue record, where it has one, and always by name. They are found through the catalogue as it is now, so merging or renaming a movement rewrites nothing.
An athlete keeps a level for up to 500 movements and up to 2000 maxes.

## 5.2 Builder

**BLD-01** The builder SHALL support add, edit, duplicate, delete, and reorder for sections, activities, and repeat blocks. Touch and keyboard buttons SHALL provide an alternative to drag-and-drop.

**BLD-02** Each activity SHALL express a movement or instruction and optional targets: duration, reps, distance, machine calories, load, or free-text guidance. Structured targets drive behaviour; free text never becomes executable logic.

**BLD-03** Repeat blocks SHALL declare a positive finite repeat count, child sequence, and optional rest between repetitions. P0 SHALL support at least two nested repeat levels, such as two sets of five circuits, with visible hierarchy.

**BLD-04** Inter-exercise transition rest, between-round rest, and after-section rest SHALL be separate settings. Defaults omit the final exercise's transition rest and the final round's between-round rest. The preview SHALL explicitly show any trailing rest the author adds.

**BLD-05** The builder SHALL support independently prescribed A/B movements, loads, reps, distances, and notes within a shared slot. A/B identity remains fixed while assignments change. Mirroring or swapping tasks SHALL be an explicit editing action.

**BLD-06** For completion-driven paired work the author SHALL choose one rule: explicit team Done, both athletes Done, or active athlete Switch. “Both Done” waits for both acknowledgements; the earlier athlete displays Waiting/Rest. The app SHALL NOT guess a barrier rule.

**BLD-07** Each section SHALL select its format, clock behaviour, cap if any, and transition to the next section. Manual Ready between sections stops scored work until readiness; explicit automatic continuation starts the next section without an implicit extra rest.

**BLD-08** Session setup SHALL allow one-session scaling or substitution per athlete without changing the stored workout. These overrides SHALL be visible during performance and in results.

**BLD-09** The builder SHALL show a human-readable summary and expanded execution preview, including round paths, rests, assignments, manual gates, and exact timed durations. Preview and player SHALL use the same compiler.

**BLD-10** Validation SHALL block starting empty, invalid, unsupported, or unbounded workouts. Errors SHALL identify the affected item and how to fix it. Invalid drafts may be saved with a visible Draft state.

Validation includes missing IDs/references, duplicate node IDs, negative/nonfinite values, zero-duration automatic loops, invalid repeat counts, unsupported nesting, empty AMRAP work lists, absent manual termination rules, mismatched athlete assignments, and incompatible completion policies. Proposed P0 limits are 1–999 repeats per node, two repeat nesting levels, 10,000 resolved timed occurrences, and a 24-hour session cap. Limits SHALL be enforced on both client and server.

**BLD-11** The builder SHALL autosave local drafts and clearly distinguish Saved, Unsaved locally, Sync pending, and Save failed. Explicit save to the server SHALL use revision conflict checking; a conflicting version SHALL NOT silently overwrite another edit. An edit made just before leaving the editor or the page SHALL still reach the draft, a draft that was saved or discarded SHALL NOT reappear, and a save that fails SHALL say so in the editor's summary and leave the edits open.

**BLD-12** Paired repeat blocks SHALL support an explicit assignment policy: fixed assignments or alternate the two task columns after each complete iteration. Alternation SHALL change prescriptions within stable A/B lanes, not athlete identity or lane order. The preview, spoken cues, checkpoints, and exported workout SHALL preserve the policy and resolve the correct assignments for each iteration. The first implementation MAY compile the policy into explicit per-round assignments; the shared model SHALL preserve its authored meaning. Nested repeats SHALL identify which repeat level triggers alternation.

**BLD-14** Between two sections the editor SHALL show one slim transition tile with one choice of what follows the earlier section.
"Wait for Ready" is the default, "Rest, then continue" adds a timed rest that defaults to 01:00, and "Continue straight away" starts the next section at once.
The choice SHALL work for every format, and the final section SHALL have no tile.
The rest is a rest node with kind `blockRest` that ends the section body, the flat task list of an AMRAP, EMOM or you-go-I-go included, with `transitionAfter: automatic`, so the file format and the schema versions stay unchanged.
Outside timed circuits the rest runs after the cap, a Finish or the last Done, the cap does not run during it, and the section is scored when it starts.
The player counts it down like any rest and announces the next section's work.
A section that has both a rest and a Ready gate, as older timed circuits can, keeps both, and its tile offers "Rest, then wait for Ready".
The section card lists slot settings first (repeat each slot, transition between slots) and round settings below (rounds, rest between rounds, A/B swap).
A transition after the last slot of each round, from older workouts, stays stored and is shown only while it is set.
The overview shows the same tile between section cards, and the difficulty rating counts the rest without taking it from a cap.

**BLD-15** Every workout the compiler accepts SHALL open in the editor, whether it was bundled, imported or written by hand, so Edit and Duplicate are never withheld from a valid workout.
Timed circuit, For time and strength lists SHALL hold, besides movements, rests of their own length at their place in the list and groups with their own rounds, rest between rounds, rest between movements and A/B swap, up to the two nested repeat levels of BLD-03.
A movement in a For time or strength list SHALL be either until Done or timed.
Saving an opened workout unchanged SHALL keep its movements, assignments, round structure and timing, except that a rest after the workout's very last movement is dropped and a rest after the last movement of each round joins the rest between rounds or sections.
Workouts that fit the plain form, one list per section with uniform rests, SHALL open in it as before, and a rest or group added to a section whose movements each repeat SHALL first turn those repeats into groups of one, keeping the timing.

**BLD-16** A field of the editor SHALL never work against the person typing in it.
Number fields in the editor and the score correction SHALL keep their own text while it is typed: an emptied field reads empty, never 0, the model receives only numbers within the field's bounds, and the field shows the stored value again when it loses focus.
A decimal field SHALL take a point or a comma, and a time field SHALL take either as the colon, while plain digits remain seconds.
Clearing an amount SHALL NOT remove a target or a load or change its kind or unit: "No target" and "No load" are the only ways to remove one, and one level of a levelled load is removed by emptying it while another level has an amount.
Reps and calories are whole numbers from 1, and distances, seconds and loads are decimals above zero.
Women's amounts SHALL survive an edit of the men's amount, including deleting and retyping it, a change between kg and lb, and the Levels switch, and a percentage carries none.
A target the form does not show SHALL be kept.
Suggestion lists (movements, authors, equipment) SHALL open on any change of the text, whatever the keyboard sends, and a tap or click on a suggestion SHALL pick it with the focus staying in the field.
Retyping a movement's name SHALL drop the link to its catalogue record together with the record's short and spoken names.
Switching a draft to Solo SHALL hide athlete B's lanes, swaps and Done rules without deleting them, so Pair restores them, and a saved solo workout carries none.

**BLD-17** A movement name typed in the editor SHALL be matched to the catalogue whatever its case, plural or punctuation.
When the field is left, a typed name the catalogue knows SHALL take the catalogue's spelling ("romanian deadlifts" becomes "Romanian Deadlifts") with the record's link, short name and spoken name, as a picked suggestion does, and a typed alias SHALL take the alias's spelling and the link.
The text SHALL NOT change while it is being typed, a field that was only visited SHALL keep what it holds, and a name the catalogue lacks SHALL stay as typed.
An equipment name typed in any case SHALL count as the known one and SHALL NOT be offered as new (LIB-08).

# 6 Workout model and execution contract

## 6.1 Three layers

The system SHALL separate authoring data, execution state, and presentation. This is the central architectural constraint.

```mermaid
flowchart TD
  W["Versioned workout structure"] --> V["Validator and compiler"]
  V --> P["Execution plan and content anchors"]
  P --> E["Session engine"]
  C["Clock and athlete actions"] --> E
  E --> U["Player projection"]
  E --> A["Audio events"]
  E --> R["Local checkpoints and results"]
  U --> F["Focus or contextual list view"]
```

**MOD-01** Every authored node SHALL have a stable ID. Every execution occurrence SHALL have a distinct identity containing its node ID, repeat path, and visit number where needed. Replaying a row SHALL preserve its content anchor but create a new occurrence. Array position alone is not an identity.

**MOD-02** The engine SHALL expose a presentation projection containing active anchor(s), current prescriptions, next actionable work, intervening rest, section/round/interval context, active athlete or lanes, available controls, and clock values. The UI SHALL NOT independently derive workout progression. The projection SHALL change only when a command or transition changes it; continuously changing values SHALL come from a separate clock read function that takes a clock observation and returns current clock values and remaining fractions. Rendering therefore reconciles the component tree only at transitions, while the perimeter and clock labels read the clock function per frame.

**MOD-03** A content anchor MAY represent one activity, a paired row, or a whole block. AMRAP normally anchors the block. Advancing the timer SHALL NOT falsely select the next AMRAP exercise.

**MOD-04** The compiler SHALL produce a deterministic execution graph or lazy plan. Fully timed paths may be flattened; manual gates and unknown-duration blocks SHALL remain explicit. A guessed schedule for manual work is forbidden. For a flattened timed run the compiler SHOULD precompute cumulative start offsets so that resolving the current occurrence for any section time is a lookup rather than a step-by-step replay; a late callback uses that lookup to find the current occurrence and SHALL still record every crossed semantic boundary exactly once and in order, so the transition history stays complete while stale announcements are skipped (ENG-02, AUD-06). The compiled plan SHALL be computed once per session and shared by preview, engine, audio, and checkpoints.

**MOD-05** Clock policy, presentation mode, athlete participation, and completion rule SHALL be separate concepts. For example, paired participation can occur inside an AMRAP or a timed circuit; it is not a mutually exclusive workout type.

Implement named formats using a bounded set of shared behaviours: sequence/repeat, timed work/rest, fixed scheduled intervals, capped blocks, and explicit manual completion/handoff. Tabata is a timed preset; a chipper and a run/station workout are manual sequences with different prescriptions. Avoid a separate progression implementation for each format or a general-purpose scripting language. Shared behaviours retain their format-specific scoring and presentation rules.

## 6.2 Minimum data entities

| Entity | Required contents |
| - | - |
| Exercise | ID, full/short/spoken names, equipment, optional notes. |
| Workout | ID, schema version, revision, metadata, ordered section tree, optional sharing provenance and attribution. |
| Activity | Stable node ID, copied prescription, targets, athlete assignments, content anchor. |
| Block | Stable node ID, type, children, repeat/interval/cap settings, completion and transition policies. |
| Program | ID, name, ordered workout references, notes. |
| Athlete profile | ID, display name, whose loads are shown (the men's or the women's), a load level per movement, dated one-rep maxes, and when it was removed. Separate from login identity: an account links to one athlete, and an athlete needs no account (LIB-10, LIB-11). |
| Session | ID, workout snapshot, mapped athletes, settings, engine version, state, clocks, active occurrence, completion acknowledgements. |
| Session event | ID, increasing sequence, session ID, occurrence ID, event type, monotonic offset, wall timestamp, payload. |
| Result | Outcome, Interrupted and Modified flags, scores by section/athlete/team, elapsed/paused time, modifications, notes, snapshot reference. |

All executable durations SHALL be integer milliseconds internally; user-facing entry may use minutes and seconds. Quantity values SHALL include units. Missing scores SHALL remain null/unrecorded, never become zero. Timestamp storage SHALL use UTC; display uses the configured local timezone.

Immutable, self-contained session snapshots are the requirement. Storing each distinct snapshot once and referencing it by a hash of its canonical JSON form (SHR-06 defines the canonical serialisation) is an optional later optimisation, adopted only when storage measurements justify it; the first implementation MAY store one copy per session.

## 6.3 Required clock distinctions

- **Session wall elapsed:** real time from session start, including pauses and readiness waits; useful for history.

- **Session active elapsed:** time spent executing work, rest, and transitions, excluding prep, pauses, and manual Ready waits.

- **Section clock:** countdown or count-up used for the section's cap or score; includes prescribed intra-section rest and transitions, excludes pauses.

- **Slot clock:** current work/rest/EMOM interval countdown.

- **Turn or split elapsed:** time since the current manual task or athlete turn began.

The player SHALL identify which clock it displays. Paused or manually altered scored workouts SHALL be marked as modified; their adjusted elapsed times must not masquerade as uninterrupted results.

## 6.4 Representative semantic fixture

The fixture is the bundled workout `workouts/default/partner-circuit.wod.yaml`, with its expected trace in `tests/unit/traces/partner-circuit.json`: after a 10-second prep, five rounds of four 40-second paired slots (Row and Kettlebell Swings, swapped, then Burpees and Air Squats, swapped) with 10 seconds between slots and 60 seconds between rounds, ending on a Ready gate.

The between-children rule inserts rest only between children; the between-iterations rule inserts rest only between repetitions. These fields SHALL NOT silently add trailing rest.

Expected timed duration: each round is 4 × 40 + 3 × 10 = 190 seconds. Five rounds plus four 60-second breaks equal 1,190 seconds, or **19:50**. Including prep gives **20:00**. Changing the repeat count to two gives **7:20** excluding prep.

| Active section time | Expected state |
| - | - |
| 0 to less than 40s | Round 1, slot 1. |
| 40 to less than 50s | Transition, next slot 2. |
| 150 to less than 190s | Round 1, slot 4. |
| 190 to less than 250s | Round rest; preview round 2, slot 1. |
| Exactly 250s | Round 2, slot 1; contextual view returns to its anchor. |
| Exactly 1,190s | Section and session complete; no extra rest or Ready gate after the final section. |

## 6.5 User-provided Markdown workout

[docs/source/example-wod.md](docs/source/example-wod.md) is a real authoring and display reference and the second canonical timing fixture. It contains a five-minute warm-up, four paired four-row blocks of ten minutes each, and a five-minute cool-down; the source's title states 50 minutes, excluding prep and Ready waits, which the resolved timing below shortens to 48:40. Work is prescribed as 40 seconds with 20-second transitions; the bodyweight/dumbbell task columns exchange athlete assignments after each round. Column headings describe task groups, not permanent athlete identities.

The resolved timing is explicit in the document: each block is two rounds of four slots at 40s with 20s transitions between them, a 20s rest between the two rounds that doubles as the column switch, and the 2-minute rest of the source after the block, which every block, including Block 4, keeps and which then runs straight into the next one, giving 3:40 + 0:20 + 3:40 + 2:00 = 9:40 per block and 38:40 for the WOD (the source's 10:00 counted a 20s transition after the last slot as well, which the editor no longer has). Warm-up and cool-down are 1-minute solo-style timed slots performed together without transitions. The builder SHALL show the authored trailing rests explicitly (BLD-04); the columns swap through BLD-12 alternation after each complete round. The general rule stands for any future prose conversion: a capped partial round SHALL NOT be described as a complete round or an equal A/B role rotation, and missing timing semantics are resolved by the author, never guessed.

| Section | Expected timed duration |
| - | - |
| Warm-up | 5:00 |
| Each block | 9:40, of which 7:40 work, transitions and round rest and 2:00 rest |
| WOD | 38:40 |
| Cool-down | 5:00 |
| Session | 48:40 excluding prep and Ready waits |

Use this document to test paired table/context layout, long movement names, multi-section navigation, trailing rest display, and per-round assignment alternation. Markdown remains a human authoring/reference format; automatic interpretation of arbitrary Markdown or natural language is outside P0. The editor or a reviewed manual conversion produces a validated workout file; imported executable files SHALL never guess missing timing semantics from prose.

# 7 Session engine and timing requirements

**ENG-01** The engine SHALL be independently testable without the UI, DOM, audio device, or server. Given the same snapshot, clock observations, and ordered commands, it SHALL produce the same state and semantic events.

**ENG-02** The engine SHALL use elapsed time from a monotonic clock while running, not repeated decrement operations. Render frames and callback counts SHALL NOT determine elapsed time. Late callbacks SHALL resolve the correct current state and cross due boundaries exactly once. The engine SHALL expose the next due deadline so the host schedules one wake-up for it and re-checks on each animation frame while visible, instead of polling on a fixed interval; progression never depends on that wake-up arriving on time.

**ENG-03** Timed intervals SHALL be half-open: a slot owns its start instant but not its deadline. At a deadline the next slot becomes current. Display uses ceiling of positive remaining milliseconds to seconds; a completed slot SHALL NOT linger showing 00:00 before advancing.

**ENG-04** The engine SHALL implement these lifecycle states: Ready, Preparing, Running, Paused, AwaitingReady, Recoverable, Completed, and Aborted. Work, rest, transition, and waiting-for-partner are substates/projections of Running. A completion-driven task continues counting while awaiting Done; it is not Paused.

| Command or event | Required effect |
| - | - |
| Play from Ready | Begin prep, then start first section. |
| Pause | Freeze all active clocks and progression, cancel pending cues, checkpoint state. |
| Resume | Continue from frozen state without silently adding time or restarting the slot. |
| Timed deadline | Apply due transitions, update context, emit only relevant cues. |
| Done | Apply the current manual completion rule; ignored if not valid for the occurrence. |
| Switch | Record the active athlete's completed turn and assign the next athlete/work unit. |
| Next or Previous | Explicit navigation; mark session modified, cancel stale cues, checkpoint. |
| Finish | Finish the applicable block/session as specified by its format. |
| Stop | Confirm ending; preserve partial result as Aborted. |
| Visibility loss | Auto-pause if Running/Preparing, save checkpoint; never auto-resume on return. |
| Reload with active checkpoint | Enter Recoverable and present Resume/End options. |

**ENG-05** P0 SHALL support Pause/Resume, Next, Previous, and Stop where applicable to the format. For ordinary timed sequences, Previous restarts the preceding execution occurrence, including its repeat path; Next skips to the next occurrence. These actions do not undo physical work or erase audit events. They preserve the enclosing section clock and cap while resetting the selected slot clock; they mark the session modified. During EMOM/every-N execution, Next/Previous SHALL be disabled so interval boundaries cannot shift; browsing future prescriptions SHALL NOT change the active occurrence. Whole sections are navigated with explicit Next section and Previous section controls in every format, while running, paused or at a Ready gate: Next section scores the section left behind as skipped and honours its Ready gate, Previous section returns to the start of the previous section (or restarts the first) and drops that section's earlier score so it is played again (version 1.11). AMRAP counters use a separate Undo counter action. The clock MAY also be nudged a few seconds either way within the current countdown; a nudge never changes the recorded training time.

**ENG-06** For Time SHALL terminate on Finish or cap. AMRAP SHALL terminate on cap or explicit early finish. At an exact cap boundary, cap processing takes precedence over a manual completion timestamp at or after that boundary; the result is Capped. UI rendering delay SHALL NOT extend the cap.

**ENG-07** EMOM/every-N slots SHALL start on the scheduled section-time boundaries. Marking work Done early SHALL show Rest until the next boundary, without advancing that boundary. If work was not acknowledged, the boundary still advances and leaves completion unreported. It SHALL NOT infer failure solely from the absence of a tap.

**ENG-08** You-go-I-go SHALL declare the work unit and round rule. Default: A turn plus B turn completes one team round. The author may instead define explicit alternating activity steps. Switch indicates completion of the current turn; switching early for convenience uses a separate Skip action and marks the session modified.

**ENG-09** In a both-done paired task, completion acknowledgements SHALL be scoped to athlete and occurrence. A second tap from A SHALL NOT count as B. At the next occurrence, acknowledgement state resets.

**ENG-10** All user commands SHALL carry an occurrence ID and unique command ID. Duplicate commands and commands targeting a stale occurrence SHALL be rejected or ignored safely. Rapid double taps SHALL NOT skip two steps or create two scores.

**ENG-11** An active session SHALL continue locally during server/network failure. Remote persistence SHALL not sit on the timing path. The app SHALL persist a full checkpoint on every command and every transition; while running it SHALL additionally write one small progress record holding the current clock offsets and the ID of the checkpoint it extends, with a target of one durable progress update per second. Recovery SHALL apply a progress record only to the checkpoint it names, so incompatible records are never combined. Between events the engine state is fully determined by the last checkpoint plus the monotonic offset, so nothing else needs writing. Derived cue events such as countdown numbers and spoken previews are not semantic events and SHALL NOT be persisted or uploaded. An explicit local-storage failure indicator SHALL appear when checkpoint or progress writes fail or fall behind the one-second target. Everything the player route needs after Play, including lazily loaded code and audio assets, SHALL be loaded before the session starts so a server outage or redeploy cannot interrupt a running session. The one exception is the optional Just do it clip (UI-32), which loads at its first tap and whose absence changes nothing of the session.

**ENG-12** After reload or process termination, the app SHALL recover paused from the last durable checkpoint, display its age, and mark the session interrupted. Unsaved time since that checkpoint may be lost; the app SHALL not infer completed physical tasks from elapsed wall time. Restore SHALL include round path, active athlete, acknowledgements, scores, and clock offsets.
A session that has ended SHALL never be offered for recovery. One that ends without a record to keep is noted as over within the same step that shows its end (`openwod.ended.v1` in `localStorage`, the last twenty), because the transaction that removes its checkpoint may never finish on a page that is closed or reloaded in that moment; the list of interrupted sessions leaves such a session out and removes what is left of it. Claiming a session back from another device (ENG-15) lifts the note.

**ENG-13** P0 SHALL not promise reliable background or lock-screen execution. If the OS suspends the app before a visibility checkpoint, recovery follows ENG-12. Network loss alone SHALL not pause the session. A hidden-app pause SHALL be distinguishable from user-requested pause.

**ENG-14** Only one tab SHALL control a given session. A second tab SHALL show an explicit takeover state, and a tab that handed its session over SHALL be inert: it takes no command and writes no checkpoint. Duplicate tab detection SHALL work without a server round trip: a Web Locks API lock named by session ID, released by the browser when the controlling tab closes, with BroadcastChannel to announce the takeover. A session that is live in another tab SHALL NOT be offered as interrupted and SHALL NOT be discardable from the library. Control across devices is ENG-15.

**ENG-15** In the server shape a running session SHALL be continuable on another device of the household.
The controlling device SHALL send every checkpoint and, while running, a progress record about every 3 seconds to the server, off the timing path. A failed send SHALL NOT raise the local-storage indicator, and a last send SHALL be attempted when the app is hidden or closed.
One device controls a session: the server SHALL accept writes from it alone, answer any other device with the controller's name, ignore a checkpoint saved before the stored one unless its revision is higher, and keep a progress record only for the stored checkpoint revision.
Other devices SHALL show such a session with the device's name and the age of its last write, without a reload (at start, on focus, on reconnect, and every 10 seconds while visible), in the library, on the workout's page and before Start. A device is never offered its own session.
Continue here SHALL claim the session, write it into the device's checkpoints in one transaction and restore it paused (ENG-12), naming the device it comes from and asking before it continues, also when it was paused there.
The previous device SHALL step aside at its next save or list read: pause, write nothing more, drop its checkpoint, release the tab lock, name the continuing device, and offer to take the session back.
Exactly one result SHALL be stored: the finished record removes the live row, an aborted record from a device that no longer controls the session is acknowledged and not stored while a completed or capped one is kept, a session that ends without a record removes its own row, and a row expires 12 hours after its last write.
Leaving the player mid-session SHALL pause it and save, so the library offers it at once.
The play route SHALL decide once, on entry, whether it restores a session, so a later read of the checkpoints never swaps the player under a live session.
The checkpoint carries who trains (ENG-17): a session keeps its lineup on the device that continues it, and that device's own lineup stays as it was.
The static shape has no hand-over.

**ENG-16** In the server shape a second device SHALL be usable as a remote for a session another device runs, without taking the session over.
The remote SHALL send only Done (also for one athlete), Switch, Pause, Resume, Start next block and the round counter with its undo. Starting and ending a session, skipping, nudging and finishing a block stay on the device that runs it.
A command SHALL name the step its remote showed and carry an id of its own: the running device applies it like a tap of its own, with the same guards, the engine refuses one for a step that has passed, and a repeated id is applied once.
The remote SHALL show what the running device shows (block, phase, the stations or the block's list, the clock, Up next), written by that device from its own screen, and SHALL count the clock on between that device's reports.
The remote SHALL be drawn like the training view it stands for: the same pulse in the phase's colour that deepens as the time runs down, the same turn to the two mark colours, the rest's and the pause's colour, and the timer ring (UI-13, UI-15, section 8.3), each as the household's settings have them. The running device sends what those follow with the clock, what is left of the slot, interval, turn or cap and how long it is, and the remote counts it on in the same way. A view without it, from a page loaded before 1.10.0, is drawn without pulse and marks.
The server SHALL only relay between open connections and store nothing of it: the running device holds one event stream for its session and hears each command at once, a remote holds one stream that carries every live session with its device's view, and a view is accepted from the controlling device alone.
A tap SHALL be answered with what the running device did with it: taken, not taken, the device not listening (it holds no stream), or no answer within three seconds. The remote SHALL say so, and SHALL keep its buttons out of reach while the device is not listening.
A stream that dropped SHALL come back by itself: the server pings every ten seconds, a stream that hears nothing for 25 is opened anew, and so is one found down when the page returns to view or the network returns.
The remote SHALL follow the session to the device it is handed to (ENG-15) and to the household's next session without a reload. Its address names no session (`#/remote`); the running device SHALL offer it as a QR code and as text, and SHALL say so when its own address is one no other device can reach.
The running device SHALL show that a remote is open, send its view only while one is, and keep its screen awake while it stands paused with a remote open.
A remote's command SHALL NOT unlock sound on the running device, which takes a tap there.
The static shape has no remote.
Where the server asks for a sign-in (NFR-09), a remote is a member's like every other page: the phone that opens the remote's address signs in first, once, and an app on an iPhone's or iPad's Home Screen keeps a sign-in of its own.

**ENG-17** A session SHALL keep who trains from its start.
The lineup is taken from the device (UI-36) when the session starts and is fixed from then on, exactly as its start time is: through a reload, a recovery and a hand-over (ENG-12, ENG-15), whatever the device's lineup becomes meanwhile.
A solo workout records lane A only, and a session started while nobody is picked names nobody.
A session restored or taken over without a lineup, from a page loaded before 1.10.0, SHALL stay unassigned and SHALL NOT be filled in from the device that continues it.
Train again starts a new session, with the device's lineup as it stands then.
The quick timer has no lineup and names nobody (UI-30).
The record SHALL name each athlete by id and by the name they had at the start, so a lane reads right on a device that no longer knows the athlete.

# 8 Workout player and visibility requirements

## 8.1 Information hierarchy

**UI-01** The default player SHALL prioritise phase, current activity/targets, primary clock, athlete assignment, round/interval position, and next actionable work. Editing controls, library navigation, and long notes SHALL be hidden from the performance layout.

**UI-02** The player SHALL support Focus and Context views. Focus presents current and next work. Context presents a window of surrounding rows/blocks with the active anchors highlighted. Both consume the same engine state and changing views SHALL not affect timing.

**UI-03** Context view SHALL automatically follow active anchors, including returning to the first row when a block repeats. User scrolling temporarily disables follow. A persistent Follow workout control restores it. Focus mode SHALL not move the main timer's position at each transition.

**UI-04** A/B positions and labels SHALL remain stable. Task changes SHALL update content within the lanes, not swap the lanes. The lanes SHALL carry no colour of their own and no side caption: they are neutral glass over the pulse, and position, badge and name tell the athletes apart. Labels remain understandable without colour. A solo session has nobody to tell apart and carries neither badge nor name (UI-29).

| Mode | Primary content | Next information and controls |
| - | - | - |
| Timed solo | Large countdown, phase, movement and target. | Next movement; intervening rest indicated. |
| Timed pair | Shared countdown, stable A/B lanes and assignments. | Next A/B assignments; switch/rest clearly labelled. |
| AMRAP | Remaining cap plus the full active exercise block in a compact readable form. | Optional round/rep controls; next section secondary. |
| EMOM | Interval remaining, prescribed task, interval number. | Next interval task; optional Done → remaining rest. |
| For Time/chipper | Elapsed section clock, current target or compact task list. | Next target, Done/Finish; cap remaining secondary. |
| You-go-I-go | Active athlete, work unit, shared clock, turn elapsed if useful. | Next athlete, large Switch control. |
| Both-done pair | Two tasks and Done states with one shared clock. | Early finisher displays Waiting/Rest. |
| Rest | Large rest countdown. | Upcoming tasks dominate the remaining space. |
| Paused/recovered | Explicit paused state and frozen values. | Resume and end; no misleading running animation. |

**UI-05** “Up next” SHALL resolve through repeat boundaries and rest nodes. During work it may show “10s rest, then Row”; during round rest it SHALL show the next round's actual assignments. At the end, it SHALL show Finished rather than a nonexistent next task.

**UI-06** AMRAP content SHALL not auto-scroll through exercises based on guessed pace. Optional manual focus can highlight an athlete-reported item without affecting the cap. When the block cannot fit at the minimum type size, the author SHALL receive a preflight warning and choose a compact label layout or manual paging before starting. The app SHALL NOT silently shrink essential text.

## 8.2 Distance readability and controls

**UI-07** At a baseline 1024 × 768 CSS-pixel landscape viewport, the player SHOULD use at least 112px for the primary timer, 40px for current movement names, and 28px for next tasks and athlete labels. These are initial design targets; final acceptance is the physical two-metre test. Critical loads/reps SHALL not be hidden in secondary notes.

**UI-08** Controls SHALL have at least 48 × 48 CSS-pixel hit areas; the principal Switch/Done control SHOULD be at least 72px high. A single Pause action SHALL remain visible. Destructive Stop SHALL be separated and confirmed. No hover-only or gesture-only essential action is permitted.

**UI-09** Layout SHALL respect safe areas, browser chrome, and portrait reflow. Essential content SHALL not clip. Initial UX acceptance SHALL include desktop Safari and Firefox, a half-monitor-width Safari window with its actual CSS dimensions recorded, and narrow phone/tablet viewports. A/B lanes SHALL retain A-before-B order when stacking vertically; controls SHALL remain touch-sized and essential text SHALL reflow instead of being scaled down to fit. Fullscreen or installed-PWA presentation is optional enhancement; normal Safari operation SHALL remain usable.

**UI-10** Text contrast SHALL meet a product target of at least 4.5:1. Phase changes SHALL use text and shape/icon cues in addition to colour. Reduced-motion settings SHALL suppress scrolling animation and decorative motion while preserving accurate state.

## 8.3 Perimeter timer

**UI-11** A thick inset border SHALL trace the usable application viewport, with rounded corners. It SHALL avoid controls and safe areas; the browser cannot draw outside its own viewport onto the physical iPad bezel.

**UI-12** For known-duration phases, remaining fraction SHALL be clamped to remainingMs/durationMs. The border starts full and drains clockwise to empty. It resets only when its represented phase changes and freezes on pause. Work uses green, then amber and red according to UI-13; rest uses a distinct phase colour (blue by default, chosen per theme in the settings) and an explicit REST label.

**UI-13** Warning thresholds SHALL be capped to the interval length so short intervals do not spend their entire duration in warning. Default amber threshold is min(10 seconds, 25% of duration); red is min(3 seconds, 10% of duration). Colour changes SHALL not flash.
The full-screen wash of a timed slot SHALL deepen monotonically from the start of the slot to its end, in one ramp from the floor to the chosen pulse strength, and SHALL never drop back at a colour mark.
At each mark the colour SHALL morph into the next one while the strength stays where it is.
The morph starts at the mark and lasts one second, or half the time to the next mark or the end when that is shorter, and it follows the engine clock, so it freezes on pause.
With reduced motion the wash stays at its floor and the colours change at the marks without a morph.

**UI-14** For EMOM the perimeter represents the interval; for AMRAP it represents the block cap; for capped For Time it represents time remaining to the cap. Uncapped count-up/manual work SHALL show a neutral border with elapsed time, not a fabricated completion percentage. The UI SHALL label the represented time context.

**UI-15** Animation SHALL derive from engine clock state and target 60fps on the reference iPad. Dropped frames SHALL not change timing. A stable layout is more important than decorative animation. The perimeter SHOULD be one SVG path or CSS conic gradient whose progress is a single custom property or stroke offset, updated from a requestAnimationFrame loop that reads the engine clock function (MOD-02); the loop SHALL stop while paused or hidden. Clock labels update only when their displayed second changes.

**UI-16** The app SHALL be installable on a phone's home screen: a web app manifest with the name, standalone display, start URL and scope relative to the served path, PNG icons including a maskable one, and an Apple touch icon with the Apple meta tags. The status bar SHALL follow the theme colour, the layout SHALL respect the bottom safe area when standalone, and the production checks SHALL verify that the manifest, its icons and the tags ship with the bundle.

**UI-17** Before a session starts, a phone-width screen (620 px or less) SHALL show the workouts on the library's first screen, with the filter groups and sorting folded behind a Filters button that counts the active filters, and SHALL fit the player's clock with the percentage beside it, compact controls and the page actions in one row. During a session the controls SHALL stay inside the frame and a recovered session SHALL not repeat Resume and End session. Keyboard help SHALL be hidden on touch screens without a hovering pointer.

**UI-18** At every width the library SHALL show one search bar with the search, a Filters button counting the active filters, and the shuffle button. Filters SHALL open the filter groups and put the sort box into that bar between the search and Filters, with its label inside the box, and on a phone the sort box SHALL take its own row under the bar. Whether the panel is open SHALL survive navigation within the browser session. This extends the phone-only fold of UI-17 to every width.

**UI-19** An address the app does not know SHALL show a "Page not found" page, and a workout link whose workout is not in the library SHALL show a "Workout not found" page naming the ID, both with a way back to the library and a confused-Travolta loop. A workout link SHALL not be called missing before the library has loaded. The library SHALL show the same loop above "Nothing matches yet". The loop SHALL keep its transparency, load only where it is shown, and hold a still frame when the system asks for reduced motion.

**UI-20** During a session the frame SHALL hold the clock, the stations or the AMRAP block, the actions, Up next and the transport controls without scrolling, in the focus and the context view, in either orientation of a tablet and after a turn from one to the other.
Wider than a phone no row gives way: a frame too short for its rows scrolls, no row is laid over another, and the clock gives up its room first (UI-27).
On a frame at most 1200 px tall the sizes of the stations, the actions and Up next follow the height, and at most 760 px tall the rows sit tighter and the percentage under the overall bar steps aside where the bar shows.
In those sizes a lane's own Done button, and the lane state that takes its place, share the athlete's label row, except on a tablet held upright (at most 900 px wide, at least 941 px tall), where they stay under the station, and a you-go-I-go lane shows no turn heading there.
The corner view switch SHALL stay inside the frame.
In the focus view the big clock SHALL stay in the same place from one slot to the next, whatever the height of the station card.

**UI-21** The header SHALL show the running version under the wordmark's lower right corner, on every screen size, so a device shows at a glance which release it has loaded.

**UI-22** Settings SHALL have a Logbook section at `#/settings/logbook` listing every session played, newest first, with paging: the workout title linked to the workout while it is in the library, the date, the active time and the score, the outcome once and only when it is not Completed, the Interrupted, Modified and Corrected flags, and small icon actions to Repeat (the snapshot when the workout is gone), Correct score (DAT-05) and Delete (DAT-14). The header's clock icon SHALL open it, `#/history` SHALL lead to it, and the per-workout past sessions SHALL reflect deletions.

**UI-23** A workout's page SHALL put the workout's chips in one row above the title, the title across the page, and the description beside a compact box of actions (Start workout, then Edit and Duplicate, then Export and Remove). Its facts at a glance SHALL be the total time, the active time, the rest time (every transition, round rest and block rest added up, so total is active plus rest), the blocks, the movements and the pieces of equipment. The editor's summary shows the same three times. A time is written plainly, which for capped work is its cap. Where open-ended work comes on top of what the clock knows, total and active carry a plus, and a workout the clock knows nothing of reads Open, as its library card does.

**UI-24** The training view SHALL show where a block stands without repeating itself. A round donut beside the clock, opposite the percentage and standing on the same baseline, SHALL have one segment per movement of the round that fills movement by movement (a timed slot with its clock, manual work as a pulse), and one dot per round of the block below it. It never moves or pushes the clock (UI-20), steps aside where a narrow screen leaves no room, and leaves AMRAP and you-go-I-go blocks to the athletes (UI-06). The overall bar SHALL be split into one segment per block. The top line names the block, the stations heading counts the movement ("MOVEMENT 2 / 4"), and the state above the clock (Work, Rest, Get ready) SHALL be large enough to read across the room. A card SHALL name each block as its work begins, and a block that waits for Ready SHALL say it is done, with its result, in the frame's accent. Both cards SHALL be no wider than a card on any screen and fade by themselves; the frame keeps its accent until Ready. When the next movement appears, the stations shown before SHALL slide out and the new ones slide in, which reduced motion suppresses (UI-10). The context view SHALL keep the movement under way in the middle of its list while its Stick to movement switch is on.
Chips on a workout card and a workout's page SHALL state what holds for the whole workout: athletes, collection and difficulty. A card's chips SHALL NOT change with what was played: how often and when a workout was last done shows on its page alone.
A format belongs to a block, so it SHALL show as a chip on each block of the workout's page and never among the workout's chips, and the library's format filter SHALL read "Block format".
A library card SHALL show, in this order, those chips, the title, the description cut to two lines, the duration, blocks and movements, the equipment, and Start and Details.
The library's filters SHALL come in this order: athletes, collection, difficulty with the same chips as the cards, duration, block format, equipment.

**UI-25** Start SHALL begin the session with that tap: on a library card, on a workout's page and on Repeat in the logbook the tap unlocks the sound (AUD-08) and the player opens in the prep countdown, with no second Start. The ready screen remains for a reload, a bookmark and the back button, which have no tap to unlock the sound with, and an interrupted or handed-over session SHALL never start by itself (ENG-12, ENG-15). The tapped Start SHALL show that it is busy and open the player once the session can sound as chosen: the sound output has resumed and the recordings it plays have loaded (the voice clips, the movement names and a recorded beep tone). It SHALL wait two seconds at most, after which the session begins with the device voice and the classic beep standing in.

**UI-26** At 620 px or less every form control SHALL use a font of at least 16 px, so iOS Safari does not zoom the page when a field takes the focus.

**UI-27** In the focus view the clock SHALL take the room the workout leaves, at every width.
The stations and their action bar SHALL keep the height of the plan's tallest station for the whole session, measured on unseen, inert copies of every distinct station drawn with the same markup at the frame's width, each with all the furniture its block can show, and never less than the tallest station actually shown. Up next keeps one line.
The clock block is the one flexible row: its digits are as large as the block allows, limited by the frame's width (the digits with the donut and the percentage beside them, where those are on) and by 320 px, and never smaller than 84 px (60 px on a phone), below which the frame scrolls.
The clock's box SHALL be the same for every slot of a session, across block boundaries, and SHALL be fitted anew after a resize or a turn.
The donut and the percentage beside the clock are sized from the clock, and where the clock is at its limit the remaining room stays above Up next.
A CAP or TURN line keeps its row for the whole session once any block shows one, and the context view keeps its fixed clock.
The clock is always bold and has no weight or size option.

**UI-28** The settings SHALL keep their controls few and of one kind.
Every colour is chosen with one compact well that shows the colour as it will appear, opens the platform's own picker with the ready-made choices in it, and brings a reset to the built-in colour while a custom one is set.
Appearance has one row per theme with that theme's accent and background, and every phase colour but work (rest, paused, first and second milestone) has a choice per theme, applied inside the player and its miniature only.
The parts of the overall progress (the bar, the percentage under it, the percentage beside the clock and the round donut) are switched independently with checkboxes: every combination fits, a part that is off leaves no gap, the clock takes the width the donut and the percentage give back, and the miniature shows the chosen parts.
A choice between two or three named options (default view, sound) is a toggle, a longer list (the six voices, the beep tones) is a dropdown, and a stored setting of an older shape is carried over, also when it arrives from another device.
A field with a visible label carries no example or hint inside it.

**UI-29** A solo session SHALL have a layout made for one athlete, not the pair layout with one side left empty.
In the training view its station is one row across the stage: the target on the left (or the seconds of a timed movement), the movement in the middle and its load on the right, with no badge and no athlete name, under the heading "YOUR STATION".
On a phone the target and the load share the first line and the movement has the next one.
With an athlete on lane A the load reads as that athlete's amount alone, at the level they chose (LIB-11). Without one it reads as the men's amount with the women's in brackets, as written.
The game plan of the context view SHALL list a solo session's movements in one column, with no column and no dash for a second athlete.
In the editor a solo movement's target and load SHALL stand side by side from tablet width.
The workout page shows one movement column for a solo workout.

**UI-30** A quick timer (LIB-09) SHALL show the clock alone: no station, no block list, no game plan, no Up next and no second view, with the timer's title in the frame's top line and the clock in the middle of the room that leaves.
An AMRAP keeps its round counter and Finish, a For Time timer the Done that stops its clock, and an EMOM has no Done.
A Tabata's ring counts the rounds ("3/8"), there being one movement, and its rest is labelled "Rest".
The rounds counted in a quick AMRAP SHALL be listed under the counter like a stopwatch's laps, the latest on top, each with the time it took and the block's time it ended at. The list is there from the first second and scrolls inside its room, so no round moves the clock, an undone round leaves the list, and a restored session keeps its rounds' times.
The cues are a workout's own, without a movement name: the beeps, "Get ready", "Go" and "Rest".

**UI-31** The training view SHALL offer a party horn button unless "Fun buttons" in Settings → Training View is switched off. The switch is on by default since 1.7.1.
The buttons of the training view's top row SHALL stay inside the frame on any width and with any font: the title shortens with an ellipsis, and the format label gives way first.
The button stands in the frame's top line from the first second of a session to its finish screen, in a normal session and a quick timer alike, and the H key fires it too.
It plays the horn of AUD-11 and changes nothing else: not the clock, not the cues, not the layout.
Silent mode shows no fun button.

**UI-32** The same switch SHALL bring a Just do it button beside the horn: a tap, or the D key, brings the speaker of that speech over the frame with his sound, and a second tap, the end of the clip or the end of the session sends him away.
He stands on the frame's lower edge with a transparent background, takes no tap, moves nothing in the layout and never touches the clock or the cues.
The clip's file is asked for at the first tap and never with the app (ENG-11), and by engine: WebKit gets the HEVC file with alpha and every other engine the VP9 one, because each plays the other's file without its transparency.
Playback starts inside the tap. With reduced motion the button is not shown and nothing plays.
The clip is a cut from #INTRODUCTIONS (2015) by LaBeouf, Rönkkö & Turner under CC BY-NC-SA, credited in `apps/web/src/assets/CREDITS.md`, the README and the switch's hint.
Under the switch, Settings → Training View SHALL offer both buttons to try, with the same horn and the same clip, loaded at the tap. Silent mode disables them, and they leave with the switch.

**UI-33** The training view SHALL offer a zoom of what it shows of the work: a Zoom out and a Zoom in button in the frame's top line, and the - and + keys, walk six steps from 75 % to 150 %.
In the focus view the zoom draws each station larger or smaller as a whole (movement, target, load, notes), and the clock takes the room the stage then leaves (UI-27). In the context view, which shows the game plan in place of the stations, it draws the plan's rows, inside the list that scrolls.
The action bar, the transport and every other row keep their size.
A step above 100 % that the frame cannot hold (it would scroll, or press a station) SHALL be taken back step by step at once, and again after a resize or a turn. What was asked for is kept, so a frame with the room shows it. A step of 100 % or less is never refused.
The zoom is this browser's own (`openwod.stage-zoom.v1`) and never part of the settings a household shares, since a phone and a tablet want different sizes.
There is none before the session starts, in a quick timer (UI-30) and on a phone (620 px or less), whose top line has no room for the buttons.
The page footer SHALL carry a Shortcuts link on every page that opens the keyboard sheet (NFR-08). The app has one such sheet, which the training view also opens on the ? key and from its Keys button. The link is not shown on a touch-only device, and the training view, which has no footer, has none.

**UI-34** In the focus view the next movement SHALL come in while a timed movement still runs: ten seconds before its end, or at half time in a movement shorter than twenty seconds, the stage shows the stations of what follows (who, movement, target, load, notes) under the heading COMING UP NEXT, each with a broken outline and a Next tag on its upper edge, and the Up next line names the movement under way instead, as NOW. One place per fact: the two never show the same movement.
It applies where the voice says “Next.” (AUD-03), by the same rule (`apps/web/src/next-up.ts`): the next work has stations of its own and follows by itself, at once or after a rest of 5 s or less. A longer rest shows the next movement itself, for its whole length. Nothing comes in during a movement ended by Done, in an AMRAP or you-go-I-go block or before one, before a Ready gate or the end of the workout, in the context view, which lists what comes, or in a quick timer.
The phase, the clock, the donut and the actions stay those of the movement under way; the clock does not move, the frame does not scroll (UI-20), and the stage keeps its room (UI-27): the ruler measures these stations too. At the boundary the stations stay where they are and lose their mark, so nothing slides a second time, and the slide that brings them in is suppressed by reduced motion (UI-10). A nudge back out of the last ten seconds takes them back.
The remote (ENG-16) keeps the movement under way with its Up next line. Settings SHALL offer a switch, Next movement early, on by default.
Since 1.9.1 an interval of an EMOM brings the next interval in as well, at the moment its work is reported done by everyone who has to, and not by the clock: until then its target and its Done are what the athletes look for. The line under the stations then reads DONE and the movement that was done, in place of the lane's DONE · REST. Stations that would be the very same again (movement, target, load and notes, for everyone) SHALL not come in, in a timed movement or an interval.

**UI-35** Where the household server asks for a sign-in (NFR-09), the app SHALL show a sign-in screen in place of every page but the training views, with a username and a password field named as a password manager expects them (`autocomplete="username"` and `"current-password"`, no capitals, correction or spell check on the username).
A wrong username and a wrong password SHALL read the same, and too many attempts SHALL say when to try again.
A running session SHALL never wait for a sign-in: the player, a repeated session and the quick timer stay as they are when the sign-in ends, and the screen comes when the session is left.
The app SHALL start from what the device last knew, the account included, so a start without a connection shows the library and trains (DAT-02): only the server's own answer signs a device out, never a network error.
Settings → General SHALL show who is signed in, with Sign out, Sign out other devices and, except for the admin of the stack variables, Change password.
Sign out SHALL forget the account and the household's library kept on the device, SHALL keep what waits to be uploaded and an interrupted session, and SHALL say how many changes wait.
Settings SHALL have a Members section at `#/settings/members`, for admins of a server with a login only: every member with name, username, what they may do, the number of devices signed in and the last use, and New member, Edit (name, username, a new password, Admin and the four permissions), Sign out everywhere and Remove.
A new member SHALL start with every permission on. Nobody removes themselves or takes their own admin role, and the admin of the stack variables is marked as set there and changes only its name.
A control an account may not use SHALL NOT be offered: without Edit the library no New workout, Create with AI, Import, drafts, Edit, Duplicate, Remove, Restore of a removed workout or change to movements, equipment names, authors and collections, and the editor's addresses open the workout's page or the library. Without Fix the logbook no Correct score and no Delete. Without Download backups no backup and no export link. Restore from backup, Move device data to the server and Members are an admin's.
Starting, repeating and exporting a workout are everyone's.
In the static shape there is no login, and every action is offered.

**UI-36** Who trains SHALL be remembered per device and shown beside Start: in the library, on a workout's page, on the player's ready screen and on the athletes' page.
The control names lane A and lane B, for a solo workout lane A alone, and one tap on it opens the lanes to pick from. A pick is taken at once, and picking the athlete of the other lane swaps the two.
Start stays one tap (UI-25) and takes the lineup as it stands.
Lane A starts as the signed-in account's athlete when the device has no lineup, or one that was stored while another account was signed in. An athlete removed since drops out once the athletes are known.
The lanes SHALL be named by who trains: before Start by the device's lineup, from then on by the session's own (ENG-17), on the stations, the Done buttons, Switch, the game plan, the recovery prompt, the remote's view and the workout's page. A lane nobody is on reads by the name of the settings.
A pair lane shows its athlete's loads, and a solo station those of lane A's athlete (UI-29, LIB-11).
The names of the lanes in Settings → General are offered only while the household has no athlete.
The logbook SHALL name who trained on each row, narrow to one athlete or to the sessions nobody is assigned to, and offer Assign athletes on a row and for every unassigned session listed, to an account that may fix the logbook (DAT-16).
Without any athlete no lineup shows anywhere.

**UI-37** The app SHALL have an Athletes page at `#/athletes`, behind an icon in the header, and a page per athlete at `#/athletes/<id>`.
The list shows every athlete with whose loads they are shown and, on a server with a login, the account that signs in as them. New athlete, Rename and Remove are offered to whoever may (LIB-10, API-05), and removed athletes are listed apart with Restore.
An athlete's page holds what is kept for them, in one place: the profile (name, loads shown for, the linked account), the totals (sessions, active time, last trained), the bests of every workout they did with its trend and how often (UI-38), the one-rep maxes, the load levels, and the recent sessions with the logbook as CSV (DAT-17).
One-rep maxes: per movement the current max with its date, the history as a small line and as a list, Add and Remove. The movements the library prescribes as a percentage and the athlete has no max for are listed to add.
Load levels: per movement, change or clear.
The header's four actions and the wordmark SHALL fit one row at 320 px.

**UI-38** A workout's page SHALL show, for each athlete of the device's lineup, how often and when they did it and, per scored block, the best result with its date, the last results, and a small trend line.
What counts as a best: for For time the lowest time of a block that was completed, for an AMRAP the most rounds and then reps of a block that ran to its cap, for You go, I go the most team rounds of a block that ran to its cap or its rounds.
A block that was ended early or skipped never counts, nor a session whose steps were skipped or repeated, nor a quick timer.
A result SHALL compare only with results of the same work, the block as it is written now (DAT-16). Editing the block starts its bests anew, and what was scored before stays listed as an earlier version.
Timed circuits, EMOM and strength keep no score: for them it is how often, and when.
A pair's result is the team's and counts for both athletes (DAT-04).
The numbers are plain: no badges and no streaks. The trend line is drawn in the theme's own tokens, with its newest point in the accent.

**UI-39** The background SHALL drift on every page but the training views and the remote: two soft lights in the theme's accent tint, each going round a point of its own slowly and evenly, a round taking over a minute.
The training views (the player's address from its ready screen to its finish, and a session played again from the logbook) and the remote SHALL have none of it, so that nothing moves there but the clock, and keep the still glow the pages had before.
The lights SHALL stand at rest under reduced motion (UI-10).
They SHALL be moved by a transform alone, take no tap, be hidden from a screen reader and add nothing that can be scrolled to.
The lights SHALL take the place of the still glow and keep apart, so that no place of the page is tinted more than the middle of one light.
Their colour is `--accent-soft`, so they follow a chosen accent in both themes and at every background depth.

**UI-40** On a household server that has found a release newer than itself (DEP-21, API-06), the app SHALL tell of it in a dialog: the version the server runs and the one that is out, a link to that release's notes that opens beside the app, **Remind me later** and **Dismiss**.
Dismiss SHALL hold for that release on that device, Remind me later for three days, and closing the dialog any other way counts as Remind me later. A release after it is told anew.
The dialog SHALL open on the library and in the settings only, never in the training views or on the remote, never while a form field has the focus or another dialog is open, and never before a sign-in. On a server with a login it is shown to admins only, since only they can have the server updated.
The page cannot update the server and the dialog says so. Settings → General names the newer release for as long as the server is behind, whatever was answered.
The static shape has no server to ask and tells of nothing: its page is as new as its host serves it.

# 9 Audio and spoken cues

**AUD-01** Settings SHALL offer Voice plus beeps, Beeps only, and Silent. Users SHALL be able to test sound before starting and select the voice and its volume, with no speed option since 1.6.0. Choosing a voice or a beep tone SHALL play it. The beeps SHALL have their own volume and a choice of tones (version 1.11). The voice, the beeps and both together SHALL each be testable on their own. No microphone permission is needed.
Two tones, the truck horn and since 1.6.0 the ship horn, SHALL each play a bundled recording of its own scheduled on the same audio clock as the synthesised beeps, a short blast for each countdown second and a longer one for the boundary, and SHALL fall back to the classic beep until the recording has loaded or if it cannot be decoded.
Both are entries of the one tone list like any other, and the truck horn keeps its stored value `horn`.
With either horn the clock SHALL hold at each timed boundary for the length of the horn's blast, the same for both, outside active time, so the next slot starts as the blast ends.

**AUD-02** Audio SHALL consume semantic engine events: prep, work start, rest start, upcoming assignment, countdown, round start, cap reached, paused, resumed, and completed. Components SHALL not independently trigger their own timers or announcements.

**AUD-03** The default sequence SHALL announce tasks during prep/rest, use short boundary cues such as Go/Rest/Switch, and count down the final three seconds. Long exercise descriptions SHALL not delay an interval boundary. Spoken aliases SHALL support short, pronounceable movement names.
Since 1.9.0 the voice SHALL also say what comes next before the countdown, as “Next.” and who does what: during a timed movement that is followed straight away by the next one, or after a rest of 5 s or less, which carries no names itself; and during a rest of 30 s or more, which says again what it said at its start.
The preview SHALL end one second before the “three”, measured from the clips of a recorded voice; the device voice, whose length is not known ahead, starts 4 s before that for one movement and 6 s for two, and its spoken countdown cuts off what is left.
It SHALL never move or overlap the countdown or the boundary cue (AUD-05): a preview that would start within the first two seconds of its slot, or whose start has passed after a pause, a nudge or a recovery, is left out and never said late.
Nothing is previewed in a movement ended by Done, before the end of the workout, before a Ready gate, before an AMRAP or you-go-I-go block, or in a quick timer. Settings SHALL offer a switch for it, on by default.
Since 1.9.1 an interval of an EMOM is previewed like a timed movement, before its countdown; an early Done, which says the next interval at once while more than 5 s are left, takes that preview back, and where it has begun already nothing is said on top of it, so an interval hears “Next.” once. A movement that is said like the one under way SHALL not be announced as next, whatever its target or load: not every minute of an EMOM that repeats one movement, and not after its Done.

**AUD-04** Paired announcements SHALL identify both athletes, for example “A: row. B: swings.” If the available rest is too short, shorten or omit the preview and retain the boundary cue. The visual display remains authoritative.
Since 1.9.0 a pair whose two lanes would be spoken alike SHALL hear the movement once, as “Both. Arm circles.”: alike is the spoken name, or the written one where there is none, whatever its case; loads, targets and notes are not spoken and may differ. This holds wherever a pair is announced: in prep, at the start of a rest, at the start of a movement ended by Done, in the preview after an early EMOM Done and in the sample of the settings. “Both.” is a recorded cue of every voice pack, and a solo session is announced without any prefix.

**AUD-05** Cue priority SHALL be: stop/pause and terminal events; transition cue; final countdown; next-task preview; optional encouragement. At most one spoken utterance plays at a time. Pause, seek, skip, and recovery SHALL cancel obsolete queued speech.

**AUD-06** Cue IDs SHALL include session, execution occurrence, cue type, and threshold. Re-renders SHALL not repeat cues. After a delay, missed countdown numbers SHALL not play as a burst; stale previews SHALL be dropped. A repeated round produces new cues for its new occurrence.

**AUD-07** Exact-boundary beeps SHOULD use preloaded/local audio or Web Audio scheduling. Because every timed deadline is known in advance, boundary and countdown beeps SHOULD be scheduled on the AudioContext clock when the slot starts, using a recorded mapping between the monotonic clock and AudioContext time, and cancelled on pause, navigation, or recovery; this removes JavaScript timer latency from the audible boundary. The AudioContext clock stops while the context is suspended and is not synchronised with the monotonic clock, so the mapping SHALL be re-established after every suspend/resume, visibility return, or recovery, and every cue scheduled under a previous mapping SHALL be cancelled before rescheduling. Browser speech is best-effort and SHALL not be the clock source. Speech support and available voices vary by device; browser speech is a supported starting approach, not a guarantee of identical voice quality or fully offline voices. [S4]

**AUD-08** The app SHALL initialise/unlock audio from an explicit user gesture and detect speech/audio errors where possible. Failure SHALL not stop the workout. A visible sound status and working local beep fallback SHALL remain available. No runtime call to a cloud AI service is required.

**AUD-09** Wake lock and sound readiness SHALL be checked in preflight. Screen Wake Lock requires a secure context and may be released by the platform, so the app SHALL detect release and reacquire when appropriate on return. Unavailable wake lock SHALL be explained before starting. [S3]

**AUD-10** A movement SHALL be announced as written. A recorded name clip of a movement record SHALL play only when the written name, or its spoken name, is that record's own name or spoken name. A name that is the name or spoken name of a bundled record SHALL play that record's clip whichever record the household points at, so a household's own record of a bundled name is heard in the recorded voice. An abbreviation that resolves to a bundled record SHALL be said in full, with that record's clip, because read aloud it is letters: a token of two or more capitals or digits such as DB, C2B or RDLs, a unit in brackets, or a cut-off word. The voice packs SHALL also record, under `names/text/`, every alias of a bundled record that is no abbreviation, and every name the bundled workouts write differently from their record (`packages/domain/src/generated/cue-phrases.json`, written by the registry bundle). Any other name SHALL be read by the device voice.

**AUD-11** The party horn (UI-31) SHALL play `dj-airhorn.m4a` on each tap at the level of a recorded beep tone, taps in a row overlapping.
With the fun buttons switched on its recording SHALL be fetched and decoded with the session's sound, so the first tap sounds at once, and otherwise at the first tap.
It is no cue: a pause, a new slot or a hidden page SHALL NOT cut it short, it holds no boundary, and Silent mode keeps it silent.

# 10 Persistence and results

**DAT-01** SQLite SHALL be the authoritative server datastore for workouts, programs, profiles, settings, and session records. All persistent application data SHALL live under a documented mounted data directory. Container replacement SHALL not lose data.

**DAT-02** IndexedDB SHALL hold current snapshots, drafts, checkpoints, and a retryable event/result outbox. Related checkpoint/event/outbox updates SHALL be transactional so recovery and upload agree on acknowledged progress. Storage work SHALL remain outside the render/timing path. Starting a loaded workout and finishing it SHALL not require continued network connectivity. P0 does not require cold-starting the entire app offline; cached offline startup is P1.

**DAT-03** Synchronisation SHALL use stable session/event IDs and idempotent writes. Repeated upload after a timeout SHALL not duplicate sessions or results. A reconnect SHALL upload pending events in order without resetting the active player. Uploads SHALL contain commands, transitions, and results only; the per-second progress record of ENG-11 stays local. Events SHOULD be uploaded in batches rather than one request per event.

**DAT-04** Results SHALL distinguish final outcomes Completed, Capped, and Aborted, with separate Interrupted and Modified flags. Recovery sets Interrupted without predetermining the final outcome: a recovered session may subsequently be Completed or Capped. Ending a recovered session without resuming records Aborted with Interrupted flagged. Store actual overrides and relevant scores: time, rounds plus reps, reps, distance, load, and optional notes. Scores may be per athlete or team, explicitly labelled. Completion of a timer is not proof that prescribed reps were completed.
Since 1.10.0 a session says who trained (ENG-17, DAT-16). A block's result is the team's: the engine keeps no score per athlete, so a pair's result counts for both athletes (UI-38).

**DAT-05** Users SHALL see recent sessions, reopen the workout snapshot, and repeat it as a new session. Correcting a score SHALL preserve the prior value and correction timestamp. Basic history is P0.
Since 1.10.0 bests and their trend per athlete are part of the app (UI-38), read from the logged results and never inferred from anything else.

**DAT-06** JSON export/import SHALL include schema version and selectable workouts/programs, and support a full application-data export excluding authentication secrets. Imports SHALL validate before applying, show counts/conflicts, and be transactional. Default import creates copies with remapped IDs; explicit replacement requires confirmation. Unknown future schema versions SHALL be rejected with a useful message.
The `openwod.export` document is at format version 2 since 1.10.0: it carries the athletes and, on each session, who trained (DAT-16). A version 1 document restores as before, with no athletes.

**DAT-07** The deployment SHALL provide consistent SQLite backup and restore procedures. Online backup must use SQLite-supported snapshot/backup facilities; copying a live database file without handling its journal is insufficient. A pre-migration backup SHALL be created and a restore rehearsal SHALL be part of release acceptance.

**DAT-08** Database migrations SHALL be versioned and transactional where supported. Startup SHALL fail with an actionable error rather than serving against an incompatible schema. Downgrades SHALL never silently reinterpret newer data.

**DAT-09** Archiving/deleting a workout SHALL not invalidate session snapshots. Clearing browser storage SHALL not erase already-synchronised server data; unsynchronised data is local-only and must be labelled accordingly.

**DAT-10** In the static shape the library SHALL live in IndexedDB of the browser profile, behind the same `Backend` interface as the server client, with the same revision, import and correction semantics, and the Settings page SHALL say where the data lives and offer persistent storage. The interface SHALL label the library as this browser's, without server wording. The static shape SHALL keep at least the newest 2000 sessions, pruning the oldest beyond that and reporting what a restore pruned.
Bests (UI-38) reach back as far as the sessions it keeps.

**DAT-11** The `openwod.export` JSON SHALL restore into either shape, replacing everything after an explicit confirmation that shows the counts and export date. The server SHALL write a pre-restore SQLite backup first. Restore SHALL be validated and all-or-nothing.
Athletes are household data and are replaced with the rest. On a server an account linked to an athlete the backup does not hold is linked to nobody, in the same transaction (DAT-16).

**DAT-12** In the server shape the settings SHALL belong to the household: one revisioned settings document on the server that every device follows, where the last change wins, picked up on start, on focus, on reconnect and on reload. Each device SHALL keep a copy for an instant and offline start, mark a change it could not upload and send it later, and validate the server's copy field by field. The first device with settings of its own SHALL seed an empty server. In the static shape the settings SHALL stay in the browser.

**DAT-13** A workout that ships with the app SHALL offer the same actions as a saved one: Edit, Duplicate, Export and Remove, each to an account that may use it (UI-35).
Editing it saves a saved workout under the same id, which takes the bundled one's place in the library and keeps its session history.
Removing it hides it, with any edits, through a list of removed workout ids in master data, and Settings → Collections lists the removed ones with a Restore button.

**DAT-14** A user SHALL be able to delete a session for good, with its score corrections, in either shape and after a confirmation. The household SHALL keep a tombstone of every deleted session id, so a later upload of that id (an outbox retry, another device) is acknowledged as already stored and never stored again (DAT-03). A session still waiting for upload on this device SHALL leave the outbox with it. In the static shape the session SHALL leave the Logbook only once its deletion is written, so a reload right after never brings it back. Deleting SHALL be idempotent and SHALL also tombstone an id not stored yet, so an upload still on its way never lands. The export SHALL not carry the tombstones, and a restore SHALL keep the target's tombstones and leave out the sessions they name, counting them.

**DAT-15** Accounts and sign-ins SHALL live in the server's database alone, outside the household's data: the JSON export SHALL NOT contain them and its restore SHALL NOT change them (DAT-06, DAT-11), so restoring a backup never changes who may sign in.
A downloaded SQLite backup SHALL leave the sign-ins out. An admin's copy SHALL keep the accounts with their password hashes, so a stack restored from it keeps its members, and any other caller's copy SHALL carry no password hash. The copy SHALL keep its schema whole, with no table dropped.
A server that asks for a sign-in refuses nothing for good. On 401 `UNAUTHENTICATED` the device SHALL hold what waits to go up as it is, without counting an attempt against it: the outbox (DAT-02), a changed setting (DAT-12), the running session's checkpoint (ENG-15) and the answers owed to a remote (ENG-16). All of it SHALL go up after the next sign-in, at once.
While a device is signed out it SHALL NOT ask the server for what would only be refused: the outbox, the live-session list and the event streams rest until the sign-in.
A queued write SHALL carry the account that made it. Refused for want of a permission (403) while another account is signed in, it SHALL stay queued for its author. Refused to its own author, it is rejected with the server's words.
A page loaded before the login existed marks an upload answered with 401 as refused for good, a player an upgrade did not reload included (NFR-13). The message of that answer SHALL never change, and the app SHALL queue again every rejected item that carries it.
A member who may not change the household's settings SHALL still change them for the device they are on: the fields they changed are kept there over the household's settings, nothing of it is sent, and the settings page says so. The device SHALL follow the household in full again once that member may change its settings or another account signs in. An empty server takes its first settings only from an account that may change them (DAT-12).

**DAT-16** Athletes SHALL be household data in both shapes: stored with the library, carried by the `openwod.export` document from format version 2 on, and replaced by a restore (DAT-11).
A session record SHALL say who trained, by lane. The household takes it as the device fixed it and never refuses an upload over it, since a refused upload is lost: a name is cut to 40 characters, lane B is dropped where it names lane A's athlete or the workout is for one, and an id it does not know is kept.
Sessions logged before 1.10.0 stay unassigned.
An account that may fix the logbook SHALL be able to say who trained in a logged session afterwards, in one session or in up to 200 at once: by the athletes' ids, under the names they have then. The last assignment stands, and it is no score correction: the session's revision stays and no history of it is kept.
The session list SHALL narrow to one athlete, on either lane, or to the sessions nobody is assigned to.
The household SHALL sign the scored blocks of every session from the workout as played: a short hash of the work a block compiles to, without its names, notes and ids and without what follows it. Results are compared by it (UI-38), and the same work saved again signs the same.
On the server, schema version 6 adds the athletes, who trained with a column per lane to filter by, the signatures, and the athlete an account trains as. Sessions already stored are signed once, inside that migration.
In the static shape the IndexedDB version SHALL stay at 3, since a new version closes the database under a page loaded before the upgrade (NFR-13): the athletes are one more row of the `master` store, one athlete's sessions are found by walking the list, and a session stored without signatures is signed when it is first listed.
What still waits to go up for an athlete is kept on the device under a key of its own and not in the outbox, where a page from before 1.10.0 would take an entry of a kind it does not know for uploaded. It is held and sent like the outbox's entries: in order, after the next sign-in, and for its author where another account may not (DAT-15).

**DAT-17** The logbook SHALL be downloadable as a CSV file in both shapes: one row per session with its date in the device's time, the workout, athlete A, athlete B, the outcome, the active time and the score.
It is offered beside the backup in Settings → General for every session, and on an athlete's page for theirs. Every member may download it, as every member may read the logbook.
Every cell SHALL be quoted, and a cell that starts with `=`, `+`, `-` or `@` SHALL be written so that a spreadsheet takes it for text and not for a formula.

## 10.1 Portable WOD sharing

SQLite remains the live datastore. YAML files are portable exchange documents; sharing a workout SHALL NOT require copying the database, accessing the container filesystem, or running another service.

**SHR-01** Each workout SHALL offer Export workout, producing one UTF-8 YAML file named from its title with a .wod.yaml suffix. The library and administration screen SHALL offer Import; administration SHALL also offer export of selected workouts/programs as one .wods.yaml pack. Import SHALL also accept the earlier JSON form, since YAML 1.2 is a superset of JSON. These actions SHALL work through ordinary browser file selection/download on desktop, tablet, and phone. Workout sharing SHALL be available when the first circuit editor is delivered.

**SHR-02** A single-workout document SHALL use the discriminator `format: "openwod.workout"`, an integer `formatVersion`, and one `workout` conforming to the separately versioned domain schema. The current file version 3 writes durations as human-readable strings such as `40s`, `1m30s` or `1:30` under keys without the Ms suffix (`duration`, `prep`, `betweenChildrenRest`, `trailingRest`, `betweenIterationsRest`); a bare number means seconds. The internal model stays integer milliseconds (section 6.2); file versions 1 and 2 predate the first release and are refused with a message to export the workout again. A pack SHALL use `format: "openwod.workoutPack"`, `formatVersion`, and workout/program collections. Files SHALL contain the complete prescriptions, targets, units, repeats, rests, section policies, A/B roles, and required movement names/short/spoken names. Referenced exercise definitions SHALL be included or resolved into copied prescriptions during export. Files SHALL remain usable on an empty compatible installation without source-server access, catalogue IDs, household athlete profiles, or linked external assets.

**SHR-03** Shared files SHALL contain workout/program content and optional author-entered attribution only. They SHALL exclude household profile identities, session history/results, authentication data, deployment configuration, and local draft state. Any author/source URL or workout notes intentionally included SHALL be visible in the export preview. Household A/B names SHALL export as role labels. The household's athletes, their load levels and one-rep maxes, and who trained in a session are no part of a shared file (LIB-10). Full application-data export under DAT-06 SHALL be a separate, clearly labelled administrative operation and SHALL NOT use the workout-sharing discriminator.

**SHR-04** Import SHALL preview titles, formats, athlete roles, timing summary, equipment, attribution, and conflicts before confirmation. Validation SHALL complete before a transactional import; invalid or unsupported files SHALL produce actionable errors without partial changes. Default import creates independent local copies, remaps local workout/program/node/reference IDs consistently, and preserves separate sharing provenance. Reimport detection SHALL use provenance identity/revision when available, not titles alone, and offer Skip or Import another copy. The preview SHALL follow the library while it is open, so a file picked before the library has loaded is recognised once it has, and a choice made meanwhile is kept while its row still offers it. Explicit replacement SHALL identify the local target, require its expected revision and confirmation, and preserve existing session snapshots. Importing SHALL never start a session automatically.

**SHR-05** Workouts SHALL support optional sharing provenance (stable sharing ID and source revision), author, source URL, description, and licence/permission text. Imports and re-exports SHALL preserve declared attribution and provenance; edited derivatives SHALL record their source and receive a distinct sharing identity. Local database identity and local edit revision SHALL remain separate from source provenance. An absent content licence SHALL remain unspecified; the application's code licence SHALL NOT be applied automatically to contributed workouts. A central directory, public accounts, and in-app publishing are deferred; users may distribute files through existing channels or Git repositories.
A saved workout takes its sharing identity at its first export, which changes the workout: an account that may not edit the library (UI-35) exports the file without one, and the workout takes its identity when somebody who may exports it.

**SHR-06** The repository SHALL publish the versioned exchange/domain JSON Schemas (which validate the parsed YAML document), readable format documentation, and valid single-workout/pack examples. YAML export SHALL use one canonical serialisation, with a fixed human-friendly key order, two-space indentation, no anchors or aliases, and no document markers, for reading and stable diffs, without volatile export timestamps; the same canonical form serves the optional snapshot hashing of section 6.2. Import SHALL accept older supported versions through explicit migrations, reject unknown newer versions, and identify unsupported workout capabilities in partial releases. Round-trip and cross-installation fixtures SHALL verify semantic equivalence of prescriptions, timing, attribution, and program references after ID remapping, by comparing a normalised representation of workout meaning with local IDs and local revision mapped out; import intentionally changes IDs, so byte equality of canonical YAML is not the test. Import SHALL reject YAML anchors/aliases and duplicate keys. Parsing and expansion SHALL enforce BLD-10/NFR-10 limits before writes; source URLs SHALL be treated as metadata and SHALL NOT be fetched automatically.

**SHR-07** The library SHALL offer an authoring guide for AI assistants: one Markdown text, built in the browser from the format rules the running app enforces, its effective movement catalogue and equipment names, and complete example files that import as they stand. The guide SHALL be offered to copy and to download, next to the published workout-file JSON Schema. A pasted reply SHALL go through the same parsing, compilation and preview as an imported file, with the workout file picked out of surrounding prose and code fences, and a failed paste SHALL lead back to the reply. The app SHALL NOT contact any AI service itself (NFR-11).

Example filename: `partner-circuit.wod.yaml`. Its workout payload is the complete fixture in section 6.4 in the human-duration form, wrapped with `format: "openwod.workout"` and `formatVersion: 3`; `workout.schemaVersion` versions the workout model independently of the exchange envelope. Program packs embed referenced workouts rather than depending on another installation's library. The public schemas SHALL specify required fields, optional metadata, ID remapping, and migration behaviour before the first sharing release.

# 11 Architecture and interface boundaries

The selected stack is React + TypeScript with Vite, CSS Modules and CSS variables, a pure TypeScript execution engine, a Node.js + Fastify backend, SQLite server storage, and IndexedDB browser storage. Use Vitest for domain/engine tests and Playwright for browser integration tests. The server uses the built-in `node:sqlite` module, so no driver compiles native code per architecture, and every dependency is pinned to an exact version in `package.json`.

Frontend, backend, and tests SHALL share the versioned domain schemas and validation rules. The schemas SHALL have one source of truth in packages/domain, from which TypeScript types, runtime validators, and the published JSON Schemas under schemas/ are generated; CI SHALL fail when a committed generated file differs from its source. The backend SHALL serve the production frontend assets and same-origin API in one application container. The static shape (DEP-15) serves the same frontend without a backend and keeps the library in the browser behind the same client interface (DAT-10). SQLite is an embedded file datastore under /data and SHALL NOT require a second database container. Development may use separate Vite and API processes, with a development proxy. An existing HTTPS reverse proxy remains external deployment infrastructure.

The engine executes on the player device. The server stores content and results; it does not send once-per-second timer ticks. Rendering, audio, and persistence subscribe to state/events without controlling progression.

Responsive layouts SHALL use available container/viewport space rather than device-name detection. The projection/clock split in MOD-02 and the perimeter technique in UI-15 keep per-frame work out of React reconciliation; this is a presentation optimisation, not a second source of progression. Prefer a small set of shared components and design tokens; add dependencies when a concrete workflow needs them.

```mermaid
flowchart TD
  G["GitHub repository"] --> C["CI tests and image build"]
  C --> R["Container registry"]
  G --> P["Portainer reads Compose"]
  R --> P
  P --> A["Application container"]
  A --> D["Persistent SQLite volume"]
  I["iPad player and local engine"] --> H["Trusted HTTPS proxy"]
  H --> A
```

## 11.1 Repository boundaries

| Path | Purpose |
| - | - |
| apps/web/ | Library, editor, player, logbook, settings, client persistence. |
| apps/server/ | HTTP API, SQLite store, migrations. |
| packages/domain/ | Versioned schema, validators, compiler, shared types. |
| packages/engine/ | Pure state machine, clock adapter contract, events and projections. |
| packages/household/ | The household's rules for revisions, imports, merges and restore, shared by the server and the static shape. |
| workouts/ | The workout registry: one hand-written YAML file per bundled workout, one folder per bundled collection, bundled at build time. |
| tests/unit/traces/ | Expected execution traces of the canonical timed workouts. |
| tests/e2e/ | User flows, network failure and persistence tests. |
| schemas/ | Published versioned JSON Schemas for domain and sharing documents. |
| docs/ | Architecture, development, deployment, the file format, the device checklist, validation records and release notes. |
| compose.yaml | Default Portainer-ready production stack. |
| deploy/compose.dev.yaml | Optional source-build/development setup. |
| Dockerfile | Multi-stage production image build. |
| .env.example | Documented configuration values without secrets. |
| .github/workflows/ | Validation, image build and release publishing. |

## 11.2 Minimum API contract

**API-01** The server SHALL expose versioned JSON endpoints under `/api/v1` for workouts, master data (collections, movements, authors, equipment), settings, sessions/results, athletes (API-05), live sessions (ENG-15), import/export, backup and health. The following operations are required.

| Operation | Contract |
| - | - |
| Read/list content | Stable IDs, revision, filtering/pagination; no secret fields. |
| Create/update content | Shared schema validation; updates require expected revision. |
| Start/register session | Accept client-generated session ID and immutable snapshot; retry-safe. |
| Append session events | Ordered per-session sequence and unique IDs; duplicate-safe. |
| Finish/update result | Idempotent finalisation; corrections distinguished from first finish. |
| Export/import | Single-workout and pack exchange under SHR-01–07; separate administrative application-data export; versioned schemas, preview/validation and transactional application. |
| Health/live | Process responsiveness. |
| Health/ready | Database available, migrations complete, service ready. |
| Sign in, sign out, members | API-04. |
| Athletes, who trained | API-05. |
| A newer release | API-06, inside `GET health/ready`. |

**API-02** Failed requests SHALL return structured errors with a machine code, readable message, and field path where applicable. Conflicts SHALL return a conflict response; validation failures SHALL not create partial records.

**API-03** No WebSocket service is required for P0. A future remote-control feature may add one without replacing engine semantics or the stored workout format. The remote of 1.9.0 (ENG-16) needed none: it uses server-sent events and ordinary requests under `/api/v1`, which pass any proxy that does not buffer a stream.

**API-04** With the admin variables set (DEP-20) the server SHALL ask every caller of the API to be signed in. Every route under `/api/v1` SHALL name what it asks of its caller, and a route that names nothing SHALL NOT start.

| Access | Routes |
| - | - |
| Open to all | `health/live`, `health/ready`, `GET login` (whether a sign-in is required and who this device is), `POST login`, `POST logout`. |
| Any member | Every other read except the backup and the export, `PUT sessions/:id`, the live sessions and the remote (ENG-15, ENG-16), `POST logout/others`, `PUT login/password`. |
| Edit the library | `PUT` and `DELETE workouts/:id`, `PUT master-data`, `POST import/pack`. |
| Fix the logbook | `DELETE sessions/:id`, `PATCH sessions/:id/results`. |
| Household settings | `PUT settings`. |
| Download backups | `GET backup`, `GET export`. |
| Admin | `POST import/restore`, `POST import/device`, `GET` and `POST accounts`, `PATCH` and `DELETE accounts/:id`, `POST accounts/:id/sign-out`. |

An admin holds every permission. Without a sign-in a route that asks for one SHALL answer 401 `UNAUTHENTICATED`, always with the same message and before an event stream opens, and without the permission 403 `FORBIDDEN` naming it. Wrong credentials, at the sign-in or as the current password of a change, SHALL answer 401 `INVALID_CREDENTIALS`, the same for a username that does not exist as for a wrong password and after the same work.
A sign-in SHALL be a random token of 256 bits in a cookie that is `HttpOnly`, `SameSite=Strict`, limited to `/api/v1`, and `Secure` when the request came over HTTPS, directly or through a trusted proxy. The database SHALL keep only the token's SHA-256. The cookie lasts 400 days, is sent again after a day of use, and a sign-in not used for 400 days ends.
Passwords SHALL have 8 to 200 characters and be kept as scrypt hashes with a salt each and their cost beside them, computed off the event loop. Usernames are kept in lower case: 1 to 64 characters from a–z, 0–9, dot, underscore, @ and hyphen.
Wrong credentials SHALL be limited to 5 per address and username in 15 minutes and 20 per address, then 429 `TOO_MANY_ATTEMPTS` with `Retry-After`, also for the right password. A sign-in clears its own name's count. Backups, exports and restores SHALL together be limited to 6 a minute per address, then 429 `TOO_MANY_REQUESTS`, with or without a login.
With the login on, a write (the sign-in included) that a browser sends from another site SHALL be refused with 403 `CROSS_ORIGIN`: one whose `Sec-Fetch-Site` is neither `same-origin` nor `none`, or, where that header is absent, whose `Origin` names another host or port than the request or is `null`. A caller that sends neither header is no browser and passes.
Ending a sign-in (Sign out, Sign out other devices, a new password, Sign out everywhere, a removed member) SHALL also close the event streams opened under it. A new password, set by its owner or by an admin, ends the account's other sign-ins.
The admin of the stack variables SHALL keep its username and password from there (409 `SET_BY_STACK`), nobody removes themselves or takes their own admin role (409 `OWN_ACCOUNT`), and a username in use answers 409 `USERNAME_TAKEN`.
A server without the admin variables SHALL ask for nothing, as before it had a login, and answers the sign-in and the members routes with 409 `LOGIN_OFF`.

**API-05** The server SHALL expose the athletes and who trained under `/api/v1`. Each write is one repeatable operation that answers the athlete after it (LIB-10).

| Access | Routes |
| - | - |
| Any member | `GET athletes`, `PUT athletes/:id/loads`, `PUT` and `DELETE athletes/:id/levels/:key`, `POST athletes/:id/maxes`, `DELETE athletes/:id/maxes/:maxId`, `GET sessions` with `athleteId` (an id, or `none`), and `PUT athletes/:id` (the name) for an admin or the account that trains as that athlete. |
| Fix the logbook | `PUT sessions/:id/athletes`, `POST sessions/athletes` for up to 200 ids. |
| Admin | `POST athletes`, `DELETE athletes/:id` (which archives), `POST athletes/:id/restore`, and `athleteId` on `POST accounts` and `PATCH accounts/:id`, also for the admin of the stack variables. |

**API-06** `GET health/ready` SHALL carry `release` with `version` and `url` when the server has found a release newer than itself (DEP-21), and no such field otherwise. The link is built by the server from the version and leads to that release on GitHub. The app takes it only with a plain version and an HTTPS link to GitHub.

Every member reads athletes and sets anyone's loads, levels and maxes, since one signed-in tablet trains two people.
`GET athletes` answers every athlete, removed ones included, and who is linked to whom. An account's `athleteId` comes with its sign-in state (`GET login`), and a device remembers it for a start without a connection.
Linking an account to an athlete that is not there answers 400 `UNKNOWN_ATHLETE`, and to one another account trains as 409 `ATHLETE_LINKED`.
Without a login every route is everybody's, as before.

# 12 GitHub Docker and Portainer deployment

Portainer supports stack deployment from a Git-hosted Compose file with a repository reference and Compose path. Git-deployed stack definitions are maintained in the repository. The default deployment SHALL use this path. [S5]

The static shape of DEP-15 to DEP-17 is the second deployment: no container and no household server, published on GitHub Pages and as a zip on every release.

**DEP-01** The repository SHALL include a root compose.yaml that deploys the entire application on Docker Standalone through Portainer Community Edition. P0 SHALL not depend on Business Edition features, Swarm, Kubernetes, a local source checkout, or host-side compilation.

**DEP-02** Production Compose SHALL reference a prebuilt image from GitHub Container Registry or an equivalent registry. GitHub Actions SHALL run validation and publish release images. Portainer pulling the repository supplies the stack definition; pulling the image supplies the application. A repository pull alone does not rebuild or publish application code. [S7]

**DEP-03** One application image SHALL package the frontend assets and backend. SQLite runs within that service, not as an extra database container. No mandatory Redis, message broker, or separate speech service is permitted in P0. The service SHALL use one replica.

**DEP-04** Persistent data SHALL use a named volume mounted at /data by default. No production dependency may require relative bind mounts into the cloned Git repository. Portainer's documented relative-path-volume support is edition-specific; named volumes avoid that dependency. [S6]

**DEP-05** Images SHALL publish linux/amd64 and linux/arm64 variants, subject to CI smoke tests on both. Smoke tests SHOULD run natively on amd64 and arm64 hosted runners rather than under emulation, and the image SHOULD avoid dependencies that compile native code during the build so both variants build from the same lockfile. Image metadata SHALL identify version, source repository, and commit. Release tags SHALL be immutable; deployment SHALL support digest pinning.

**DEP-06** Compose SHALL include restart policy, readiness health check, graceful shutdown, configurable host port, and documented volume ownership. The application SHOULD run as non-root with only required write access. No Docker socket mount or privileged mode is needed.

**DEP-07** Configuration SHALL be provided through Portainer stack environment variables or explicitly documented secrets. The default production Compose SHALL not require an untracked .env file to exist on the server.

| Setting | Required behaviour |
| - | - |
| APP_IMAGE | Required full image reference, preferably a pinned release or digest. The example namespace is clearly a placeholder. |
| HTTP_PORT | Configurable host port, default 8080. |
| DATABASE_PATH | Defaults to /data/app.sqlite inside the persistent volume. |
| LOG_LEVEL | Defaults to info, and excludes full workout content. |
| TRUST_PROXY | Explicit setting for a known reverse-proxy deployment, default false. |
| HTTPS_KEY, HTTPS_CERT | Both or neither (DEP-18): set, the container serves HTTPS itself. |
| ADMIN_USERNAME, ADMIN_PASSWORD | Both or neither (DEP-20): set, every device signs in, and the two name the admin. |

The exact environment names are documented in `.env.example` and `docs/deploy.md`. Production acceptance uses trusted HTTPS, since wake lock and installation need a secure context.

**DEP-08** A new deployment SHALL require only repository URL/reference, Compose path, image reference and environment values, plus registry credentials when the image is private. Git authentication and registry authentication SHALL be documented separately. No terminal commands should be necessary on the standard Portainer route.

**DEP-09** The repository SHALL offer an equivalent Docker Compose CLI route for troubleshooting. A separate development configuration may build from source; it SHALL not complicate the production route.

**DEP-10** The release workflow SHALL test, build, and publish the image before presenting that version as deployable. A failed test SHALL block release publication. Fork/setup instructions SHALL explain registry namespace, package visibility, and the first successful image publication.

**DEP-11** The update procedure SHALL specify image selection, image re-pull/redeploy, automatic migration, readiness verification, and retained volume use. Automatic application updates SHALL be off by default. The previous image and pre-upgrade database backup SHALL be retained for rollback.

**DEP-12** Rollback documentation SHALL distinguish image-only rollback from database restore. If schema compatibility is absent, restoring the matching backup is required and may discard newer writes; the administrator SHALL be told before doing so.

**DEP-13** Backups SHALL be downloadable or copyable outside the active container/volume. Stack recreation using the same volume SHALL preserve data. Documentation SHALL explain volume identity and that changing the stack/volume name may create a separate empty datastore.

**DEP-14** The README SHALL contain a short Portainer walkthrough, configuration table, HTTPS example, backup/restore instructions, upgrade/rollback procedure, and troubleshooting for permissions, private images, audio, wake lock, and unhealthy startup. Exact tested Portainer/Docker versions SHALL be recorded for each release.

**DEP-15** A static build target (`vite build --mode static`, define `__OPENWOD_STATIC__`, relative base `./`, output `dist/static`) SHALL produce a site that runs from any static web root and from `https://<owner>.github.io/<repo>/` without rewrites, from the same sources and the same cue scripts as the image.

**DEP-16** Every `v*` tag SHALL publish the static site to GitHub Pages and attach `openwod-static-<tag>.zip` to a GitHub Release whose body is `docs/releases/<tag>.md`, both gated on the image smoke and on the static smoke in three engines. A manual workflow run SHALL build and smoke the static site without publishing it. Existing releases SHALL never be overwritten.

**DEP-17** The production smoke SHALL run in both shapes and SHALL be base-path safe, so the same spec checks the container, a `vite preview` of the static build, and the live Pages URL.

**DEP-18** The container SHALL serve HTTPS itself when `HTTPS_KEY` and `HTTPS_CERT` are set, each a PEM file path inside the container or the PEM text with newlines written as `\n`, SHALL refuse to start when only one of them is set, and SHALL serve plain HTTP for a reverse proxy when neither is. The health check SHALL follow the protocol in use.

**DEP-19** A release SHALL publish its image under its version tag and also move the tag `latest` to it, so a stack may follow the newest release by re-pulling. A pre-release tag and a manual run of the workflow SHALL leave `latest` alone. Nothing updates by itself (DEP-11), and a version tag or a digest remains the recommended reference.

**DEP-20** The login SHALL be switched on by two stack variables, `ADMIN_USERNAME` and `ADMIN_PASSWORD`, set together: a username as API-04 defines it and a password of 8 to 200 characters. An empty value counts as unset, since a stack passes empty defaults. Only one of them, or a value out of bounds, SHALL stop the container with one line naming the variable (DEP-07).
At every start the server SHALL create the admin they name or bring it in step. The account is found by its mark, not its name, so a new `ADMIN_USERNAME` renames it. Its password is hashed again only when `ADMIN_PASSWORD` no longer matches the stored hash, which signs its devices out: the variable is the password reset, and a plain restart signs nobody out. A username a member already has SHALL stop the start with a line naming `ADMIN_USERNAME`.
Without the two variables the server SHALL run open as before it had a login and say so once in its log at start, so an upgrade locks nobody out. There is no sign-up in the app: the first visitor of a fresh server claims nothing.
Behind a reverse proxy `TRUST_PROXY` SHOULD list the proxy's addresses rather than be `true`, so the limit on wrong credentials counts the real client.

**DEP-21** The household server SHALL ask GitHub for the project's latest release at its start and once a day after it, and know a release as newer by its three version numbers; a draft, a pre-release and a tag that is no version count for nothing.
It is the one call the server makes to the outside. It SHALL carry nothing of the household: no version, no identifier, no address but the one the connection has. The devices ask nobody but their own server.
A call that fails, is refused or answers with something else SHALL change nothing and be tried again the next day, with a line in the log at `debug` only.
`RELEASE_CHECK=false` SHALL leave the call out, and the server then says nothing of releases. Any other value than `true`, `false` or empty stops the start and names the variable (DEP-07).

## 12.1 Portainer acceptance path

1. Publish a tested version to the chosen registry.

2. In Portainer, create a stack using Repository, select the Git URL/reference, and set Compose path to compose.yaml.

3. Enter documented variables and credentials if necessary; deploy without changing source files.

4. Confirm healthy status and load the library through the configured URL.

5. Save a workout, run a session, redeploy the same stack, and verify both records remain.

6. Upgrade to a fixture release with a migration, verify data, then rehearse the documented rollback on test data.

# 13 Nonfunctional requirements

| ID | Requirement and acceptance target |
| - | - |
| NFR-01 | On the recorded reference device/browser in the foreground, a 60-minute timing test SHALL end within 250ms of the test reference clock, excluding deliberate pauses. Individual visible boundaries SHOULD be within 150ms; exact speech latency is not guaranteed. Fake-clock tests verify exact engine deadlines; the browser suite verifies the visible boundaries under the injected clock. No real-duration run is a release gate (version 1.11). |
| NFR-02 | A delayed callback test SHALL produce correct state with no accumulated tick drift and no replay burst of obsolete cues. |
| NFR-03 | At two metres, both users SHALL correctly identify current task, primary time, A/B role, and next task in at least 9 of 10 random screen states each, under normal room lighting. |
| NFR-04 | With 1,000 workouts and 10,000 session summaries, library search SHOULD respond within 500ms and a preloaded workout SHOULD enter prep within 300ms on the reference hardware/LAN. Search SHOULD use SQLite full-text search or an indexed search column with server-side pagination; the client SHALL NOT download the whole library to filter it. |
| NFR-05 | A 60-minute session SHALL remain usable with network disabled after setup; reconnection SHALL synchronise one result without duplicates. Verified under the injected clock in the browser suite and by the production smoke test (version 1.11). |
| NFR-06 | Server idle memory SHOULD remain below 256MiB and routine household use below 512MiB, excluding optional future TTS. Measure on the recorded deployment hardware. |
| NFR-07 | Initial player and editing acceptance SHALL pass in desktop Safari and Firefox, including a recorded half-monitor-width window and responsive tablet/phone viewports. Automated browser tests SHALL cover Chromium, Firefox, and WebKit, with WebKit described as engine coverage rather than the installed Safari browser. Later physical iPad/iPhone smoke tests SHALL record device/OS/browser versions and cover touch, sound, wake lock, safe areas, and performance; home-screen mode SHALL be tested if offered. Physical-device checks SHALL NOT gate initial implementation or desktop UX review. |
| NFR-08 | Essential controls SHALL be keyboard accessible with visible focus and accessible names. Screen-reader output SHALL announce phase changes without reading every second. |
| NFR-09 | Authentication SHALL protect the API's data, the backup and the exports wherever the admin variables are set (DEP-20): sessions with secure cookie settings appropriate to HTTPS, hashed passwords, throttling of wrong credentials, and protection against cross-site state-changing requests, as API-04 details. Accounts are members of one household with permissions an admin sets (UI-35). A server without the variables stays open, for a trusted home network. Taken up in 1.10.0, having been deferred until then. |
| NFR-10 | Untrusted import content SHALL be treated as data, never executable HTML/script. Request/import sizes and model expansion SHALL be bounded. |
| NFR-11 | Core operation SHALL not require third-party accounts, analytics, cloud AI, or an external exercise API. Browser/OS speech behaviour is a separately tested capability. |
| NFR-12 | Schema migrations, domain validation, and engine transitions SHALL have automated tests. Production errors SHALL include actionable diagnostics without secrets. |
| NFR-13 | Application upgrades SHALL not replace a running player's assets mid-session. An available frontend update SHALL apply at idle/reload after the session ends. Assets SHALL use content-hashed filenames, and the player SHALL preload every chunk it can need before Play (ENG-11). |
| NFR-14 | The repository SHALL include a licence selected before public release, a dependency lockfile, and documented asset/voice licensing. The repository licence is GNU GPL version 3 and SHALL be retained. |

Reference hardware, browser versions and CSS viewport sizes are recorded with each round in `docs/validation.md`. Record physical mobile hardware when available. These thresholds are targets to test, not measured performance claims. The two-metre recognition test applies to shared-display use, not handheld phone use.

# 14 Acceptance scenarios and traceability

Tests below define release gates at their applicable milestones. Unit tests use a fake monotonic clock; desktop/browser tests verify integration and responsive behaviour; later real-device tests verify visibility and platform behaviour. The browser build SHALL accept an injected clock and audio stub behind an explicit test flag so timing scenarios such as AT-01 run in seconds under Playwright rather than in real time. AT-18 and the device checklist stay on real hardware; the real-duration 60-minute run is no longer a release gate (version 1.11). The clock and audio injection SHALL exist only in test builds and SHALL NOT be reachable in the production image. Browser tests SHOULD replay the same fixture traces as the engine unit tests.

| Test | Scenario and expected outcome | Requirements |
| - | - | - |
| AT-01 | Execute the five-round fixture: exactly 19:50 active duration, 20:00 including prep; no final transition or round rest. | BLD-03/04, MOD-04, ENG-02/03 |
| AT-02 | Change the fixture to two rounds: active duration 7:20, or 7:30 including prep; at active time 4:10 return to slot 1 with Round 2/2. Both lanes remain correctly labelled. | MOD-01/02, UI-03/04 |
| AT-03 | Pair assignments change Row/Swings → Swings/Row; A remains left and B right; next preview resolves through rest. | BLD-05, UI-04/05 |
| AT-04 | Run a 10-minute AMRAP with three movements. After one minute without taps, the list is unchanged and cap is 9:00; finish at 10:00 without fabricated reps. | MOD-03, ENG-06, UI-06, DAT-04 |
| AT-05 | Complete EMOM work at 20s. Rest lasts until 60s; next task starts exactly then. Missing a Done tap never shifts the schedule. Next/Previous are disabled; browsing future prescriptions does not change the active interval or deadlines. | ENG-05/07 |
| AT-06 | A completes a you-go-I-go turn and taps Switch twice rapidly. Only one switch occurs; after B completes, team round increments once. | ENG-08/10 |
| AT-07 | Both-done task: A taps Done twice, B has not. Task remains active; B's later Done advances once. | BLD-06, ENG-09/10 |
| AT-08 | Finish For Time at 299.9s of a 300s cap: Completed. At 300.0s: Capped. Event order and status are deterministic. | ENG-03/06 |
| AT-09 | Pause with 23s remaining for 30 real seconds. Resume at 23s; border frozen while paused; no queued countdown plays. For a 10s work slot, amber starts at 2.5s and red at 1s remaining under UI-13. | ENG-04, UI-12/13, AUD-05 |
| AT-10 | Delay processing across several timed boundaries. Resolve current occurrence correctly; do not announce missed countdown numbers. | ENG-02, AUD-06, NFR-02 |
| AT-11 | Disconnect network mid-session, finish, reconnect and retry upload twice. Exactly one complete session/result exists. | ENG-11, DAT-02/03 |
| AT-12 | Reload in round 3 during athlete B's turn. Recover paused from checkpoint with correct lane, round, clock and acknowledgements. Finish after resuming: outcome Completed, Interrupted true. End from recovery: outcome Aborted, Interrupted true. | ENG-12, DAT-04 |
| AT-13 | Hide the app, return, and test wake-lock reacquisition. Show Paused, require Resume, preserve state. If terminated, use checkpoint recovery. | ENG-13, AUD-09 |
| AT-14 | Edit a workout while a snapshot session is active. Running prescriptions and saved history remain unchanged. | LIB-05 |
| AT-15 | Import malformed/oversized/future-schema data. Reject without partial changes. Export/import a valid program and remap references correctly. | BLD-10, DAT-06, NFR-10 |
| AT-16 | Exhaust or deny local storage. Display failure clearly; do not claim recovery is available. Existing server records remain intact. | ENG-11, DAT-09 |
| AT-17 | Use long exercise names, large rep targets, and two athlete lanes in desktop Safari/Firefox at full and half-window widths, plus tablet/phone portrait and landscape viewports. No critical clipping or whole-page horizontal scrolling; stacking preserves A-before-B order and touch-sized controls; preflight flags non-fitting AMRAP content. | UI-04/06/07/09, NFR-07 |
| AT-18 | Complete the physical two-metre recognition test and a 30-minute audio session with music at normal training volume. No conflicting/stale cues. | UI-07, AUD-03/06, NFR-03 |
| AT-19 | Deploy from Git in Portainer, preserve data across redeploy, migrate and restore a backup without server-side source builds. | DEP-01–14, DAT-07/08 |
| AT-20 | Execute a custom run → station → run sequence. Clock never auto-completes distance; manual Done records splits and correct next work. | BLD-02, MOD-04, DAT-04 |
| AT-21 | Open a second tab for the same session. It cannot produce duplicate audio, events, or conflicting timer commands. | ENG-14 |
| AT-22 | Complete a mixed session: timed warm-up → Ready → manual strength/rest → Ready → capped AMRAP. Each clock and transition follows its declared scope. | BLD-07, MOD-05, ENG-04/06 |
| AT-23 | Execute two sets of two circuits with distinct between-circuit and between-set rests. Compare occurrence IDs, repeat paths and duration against a hand-calculated trace. | BLD-03/04, MOD-01 |
| AT-24 | Restart the server during active play; then restart the container after saving results. Player continues locally and stored results survive. | ENG-11, DAT-01, DEP-04/06 |
| AT-25 | Export one paired workout through its menu as .wod.yaml, import into an empty second installation through the browser, and compare prescriptions, assignments, repeats/rests and compiled duration. No source catalogue/profile setup is required. Household names, results, credentials and configuration are absent from the shared file. | SHR-01–04/06, LIB-05 |
| AT-26 | Import a file twice and import another file with colliding local IDs. Preview identifies known provenance, offers Skip/Import another copy, remaps copied IDs/references, and leaves existing workouts and session snapshots unchanged. A title match alone never overwrites content. | SHR-04/05, DAT-06/09 |
| AT-27 | Export/import a program pack with two workouts sharing an exercise reference. All required movement definitions and program references resolve on a fresh installation; attribution/provenance survive re-export. Editing a derivative gives it a distinct sharing identity while recording its source. | SHR-02/05/06, LIB-02/03 |
| AT-28 | Import malformed, oversized, unknown-version or unsupported-capability sharing files. Preview reports actionable failures and no records are written. Validate published examples against schemas and round-trip supported older fixtures through migrations. | SHR-04/06, BLD-10, NFR-10 |
| AT-29 | Execute the fixture converted from example-wod.md: each block 2 × 3:40 with a 0:20 rest between the rounds plus a 2:00 rest after it, WOD 38:40, session 48:40 excluding prep and Ready waits, every rest shown in the preview. Alternate bodyweight/dumbbell assignments after each complete round, keep athlete A/B lanes stable, preview the next round correctly, and recover/export/import the same policy. | BLD-04/10/12, MOD-01/02, SHR-02/06 |
| AT-30 | Open the authoring guide in both shapes. It lists every section format with its settings, the movement and equipment names of this installation, and examples that import unchanged. Paste an invalid reply: the import error appears with a way back to the reply and nothing is written. Paste a valid reply wrapped in prose and a code fence: the preview shows the workout and Save and edit opens it in the editor. | SHR-04/07, NFR-11 |
| AT-31 | Rename an author, merge two others, undo one merge, delete an author and restore it. The library pages, search and Author filter follow each change, the files are unchanged, and the editor suggests the kept spelling while typing and nudges a near-duplicate. | LIB-02/04/06 |
| AT-32 | Play the partner circuit in the context view at tablet and phone widths: the donut reads movement 4 of 4 with 4 rounds left at the fourth station, the active row lies inside the visible list, and round 2 begins at movement 1 of 4. Play full-body-partner: a card names block 1 and fades, block 1 done shows while waiting for Ready, and block 2 is named with its rounds. A lane written "Plank rows" is announced as written, never with the Renegade rows clip. | UI-06/10/20/24, AUD-10 |
| AT-33 | Import a workout whose Tabata block has a 10 s rest of its own after each movement and whose For time block has a timed stretch: its overview offers Edit and Duplicate, the editor shows the rests as rows and the stretch as timed, a changed rest and an added two-round group change the live summary by their exact time, and the saved workout reopens with both. Every bundled workout and 300 generated trees reopen and save with the same work, rounds and rests between works. | BLD-03/15, MOD-01 |
| AT-34 | Start a session on device A and play into round 1. Device B, already on the library, shows "Session running on A" after a focus event without a reload. Continue here on B: the player opens paused with "Continued from A", the block, round and clock of A, and Resume continues at that clock. A's next save makes it show "Continued on B." and ignore Space. B finishes: exactly one session in the logbook, no live row, and A offers nothing after a reload. Hide the app mid-session: the other devices read it as paused. End a session too short to count: no live row remains. Take a session back on A: it asks first and B steps aside. | ENG-15, ENG-12, ENG-14, DAT-03 |
| AT-35 | In the editor choose Metres and delete the amount: the kind and the field stay, and 25 saves as 25 m, while 1,5 km saves as 1.5 km. Delete and retype a men's level of a bundled levelled load, change kg to lb and switch Levels off: the women's amounts stay. Tap a movement suggestion: it is picked and the field keeps the focus. Type romanian deadlifts and leave the field: it reads Romanian Deadlifts, and it did not change while it was typed. Switch a pair draft to Solo and back: athlete B's movement returns. Leave the editor straight after an edit: the draft has it. | BLD-16, BLD-17, BLD-11 |
| AT-36 | Play Fran at 1180 by 820: the station is headed "YOUR STATION", has no badge and no "Athlete A", and shows the target, the movement and the load in one row with the movement in the middle of the card. The context view's active row has three cells and the game plan no dash. At 390 by 844 the movement stands under the target. With no athlete on lane A the load reads as written, every level with the women's amount in brackets, and with one it is that athlete's amount at their level alone. | UI-29, UI-04, LIB-11 |
| AT-37 | From the library open the quick timer and set a Tabata of 2 rounds, 0:05 work and 0:05 rest: Start opens the player counting down, with no station, no Up next and no view switch, and the ring reads round 1 of 2, then 2 of 2. The Logbook lists "Tabata: 2 × 0:05 / 0:05", Repeat plays it again, and the library counts the workouts it counted before. An AMRAP timer lists two counted rounds with their times, the later on top, and loses the third when it is undone. A For Time timer stops on Done, and an EMOM shows no Done. A reload mid-timer restores it, and Start with other numbers plays those. | LIB-09, UI-30 |
| AT-38 | The fun buttons are on by default. Switched off, a running session shows no horn button. Switch them on again: the button is there once the session runs, not on the ready screen, and nothing of the horn is loaded yet in a test build. H asks for `dj-airhorn.m4a` once, and further taps ask for nothing more. The clock reads what it read. In Silent mode the button is gone. | UI-31, AUD-11 |
| AT-39 | With the fun buttons on, tap Just do it in a running session: the clip's file is asked for only then, `just-do-it.mov` in WebKit and `just-do-it.webm` elsewhere, and never the other. Its layer takes no pointer events, the clock runs on, and Pause under it still works. With reduced motion there is no Just do it button and no video element. | UI-32, ENG-11 |
| AT-40 | In a running pair session at 1180 by 796, Zoom in draws the stations at 115 %: the station is taller and nothing scrolls. The - key twice gives 85 % and a shorter station, + gives 100 % and the first height again, and Zoom out stops at 75 %. The step is kept under `openwod.stage-zoom.v1`, not among the preferences, and the next session opens with it. With 150 % stored, a frame 520 px high shows less than 150 % with Zoom in disabled and nothing scrolling, a frame 1400 px high shows 150 %, and the low frame takes it back again. In the context view the row under way grows. On a phone there are no zoom buttons and a stored step changes nothing. A quick timer has none. | UI-33 |
| AT-41 | Every name, short name and alias of the bundled catalogue and every name the bundled workouts write finds a recorded clip. "DB RDLs" plays the Dumbbell Romanian Deadlifts clip and "C2B" the chest-to-bar one, "Plank Rows" a clip of its own, and a household record "Kettlebell Halos" under an id of its own the bundled clip. A short name the catalogue does not know stays with the device voice. The production build serves a record clip and an alias clip in every pack, with more than 550 names each. | AUD-10 |
| AT-42 | With Fran running on device A, device B opens `#/remote`: it names A, shows the phase, the movement with its target and load, and nothing scrolls sideways at 390 px. A shows that a remote is open. Done on B advances A, and a Done on A shows on B. Pause on B pauses A and both clocks read the same; Resume continues. The live session still names A as its controller at generation 1. In a pair's both-done step each athlete's Done on B marks that lane on A, and a command that names a step that has passed is answered as not taken and changes nothing. Switch, Round, Rep, Undo and Start next block act on A. When A leaves the player, B says that A is not listening and its buttons are disabled; when device C continues the session, B names C and its Resume and Done land there. A's Remote dialog shows a QR code and the address `#/remote` under its own origin, and says when that address works on A alone. In the static shape `#/remote` says there is nothing to reach and a session offers no Remote button. |
| AT-43 | In a pair session whose stations follow each other without a rest, with a recorded voice: “Next.” and who does what play during each timed movement and end one second before the “three”, and a pair with the same movement hears “Both” and the movement once, in prep as well. A rest of 5 s leaves the names to the movement before it, a rest of 10 s says them itself, and a rest of a minute says them at its start and again before its countdown. Stations of 14 s get no preview, a pause places it anew, and one whose start has passed is not said. Nothing is previewed before a Ready gate or the end, or with the switch off. | AUD-03/04/05/06 |
| AT-44 | In a pair session whose first stations are a minute each with no rest between, at 11 s left the stage shows the movement under way; at 10 s it shows the next one's stations for both athletes under COMING UP NEXT with two Next tags, the line below reads NOW and the movement under way, and Up next is gone, while the phase still reads Work, the clock stands where it stood and the frame does not scroll. A nudge back takes it back, a pause keeps it, and at the boundary the same stations stay without their mark. A solo station does the same. Nothing comes in before a rest of 10 s or a minute, in the context view, or with the switch off, and a phone used as a remote keeps the movement under way. | UI-34, UI-20/27, AUD-03, ENG-16 |
| AT-45 | On a server with the login on, the library's address shows the sign-in screen and nothing of the household, with fields a password manager fills. A wrong password says so and keeps the username. After the sign-in the library shows, and still after a reload. Settings names the account and its role. A second device of the account, signed out from the first with Sign out other devices, shows the sign-in screen at its next load while the first stays signed in. Sign out starts the page over on the sign-in screen, and the household's cached library is gone from the device. | NFR-09, API-04, UI-35 |
| AT-46 | The admin adds a member in Settings → Members, whose four switches start on, and leaves only Fix the logbook on. Signed in on another device, that member finds no New workout, Create with AI or Import, no Edit, Duplicate or Remove on a workout's page but Start and Export, the editor's addresses opening the workout's page and the library, no Members section, no backup, export or restore, and the authors list without New author. Requests forced past the page are answered 403 with the permission. A theme the member chooses shows on that device, stays through a reload, and never reaches the server or the admin's device. | API-04, UI-35, DAT-15 |
| AT-47 | A member starts a pair session and the admin signs them out everywhere a minute in. The device learns of it from its next request: the training view shows no sign-in screen and the clock runs on to the end of the workout. Nothing of the session is on the server yet. Leaving the training view brings the sign-in screen, which says that one change waits, and after the sign-in the completed session is in the logbook without a refused upload. | UI-35, DAT-15, DAT-02, NFR-05 |
| AT-48 | Add two athletes and put them on lane A and lane B from a library card. Start on that card begins the session with one tap. The stations carry the two names, a reload mid-session keeps them although the device's lineup was cleared meanwhile, and the logbook row names both. A household without athletes shows no lineup, plays under the names of the settings and logs a session that names nobody. | LIB-10, ENG-17, UI-36 |
| AT-49 | Two devices, each with a lineup of its own. A session started on the first is continued on the second: its lanes read the first device's athletes there, the stored session names them, and the second device's own lineup is as it was. | ENG-17, ENG-15, UI-36 |
| AT-50 | Three sessions were logged before any athlete existed. Assign two athletes to one of them on its row, then one athlete to the two listed under Nobody assigned. No row reads Corrected, the filter lists what each athlete trained, and a reload keeps it. | DAT-16, UI-36 |
| AT-51 | With an athlete on lane A play Fran three times, in 4:00, 3:30 and 4:30, and a fourth time ended with Finish block after 20 s. Fran's page shows the best 03:30, the last results with the ended one marked, and a trend of three. After the block's cap is edited the best is gone and the earlier results read as an earlier version, and the next run is the best. | UI-38, DAT-16, DAT-05 |
| AT-52 | In a pair session pick Heavy for the kettlebell swings on lane B: the station shows that weight alone, the other athlete still sees every level, and the next session after a reload shows it again. Add a one-rep max of 100 kg for the pause front squat on the athlete's page: its 60, 65 and 70 % read 60, 65 and 70 kg with the percentage beside. The logbook as CSV has one row for the session, with both athletes. | LIB-11, UI-37, DAT-17 |
| AT-53 | The household server names a release newer than itself. The library opens a dialog with both versions and a link to the release's notes that has the focus. Remind me later closes it, and neither a reload nor the settings bring it back, where Settings → General still names the release. Three days on it is told again, Escape closes it as Remind me later does, and after Dismiss it stays away for that release but not for the one after it. It never opens in the training view, on a workout's page, or while the search field has the focus, and on a server with a login an admin is told and a member is not. |

# 15 Where things stand

Recorded 21 December 2026, plan version 1.34.
All P0 requirements and the 52 acceptance scenarios are implemented with automated tests at their applicable layers.
The detailed change history lives in the git log, the release notes under `docs/releases/` and `docs/validation.md`.

**Releases.**
Every release has its notes in `docs/releases/v<version>.md`, and the current one is 1.9.1, with 1.10.0 under way on `main`.
Two tags carry no image: `v1.0.0` failed in validation before any image was built, so 1.1.0 is the first published one, and the workflow of `v1.5.0` stopped in the production smoke test, so 1.5.1 publishes its changes.

**New in 1.7.0:**

- Solo sessions have a layout of their own (UI-29, issue #6): a one-row station without badge or name, a one-column game plan, and a solo movement's target and load side by side in the editor.
- The quick timer (LIB-09, UI-30, issue #11): Tabata, EMOM, AMRAP or For Time from a few numbers, played as the clock alone and never saved to the library. It is the library's primary action, and New workout a quiet one. A quick AMRAP lists its rounds with their times.
- The fun buttons (UI-31, UI-32, AUD-11, issues #14 and #15): a party horn and the Just do it clip in the training view, behind one switch that is off by default.
- The release workflow also moves the image tag `latest` (DEP-19), from this release on.
- Fixed: in the static shape a deleted session came back when the page was reloaded before the deletion was written (DAT-14).

**New in 1.7.1:**

- The stations' zoom (UI-33): Zoom out and Zoom in in the training view, with the - and + keys, kept per browser.
- A Shortcuts link in the page footer opens the keyboard sheet from every page (UI-33, NFR-08).
- The fun buttons are on by default and can be tried in the settings (UI-31, UI-32). A browser that ran 1.7.0 has the earlier default stored and keeps it.
- The top row of the training view holds its buttons on a narrow phone: the title shortens and the format label gives way (UI-31).
- A library card no longer shows when its workout was last done. Its page still does.
- The settings section is titled Training View, its two long hints are shorter, and the count columns of the settings lists are centred.
- Fixed: a quick timer started from the timer page named its placeholder movement in the device voice after Get ready. The flag that leaves the names out was set by an effect that ran after the first cue. It now comes with every update of the sound (UI-30).

**New in 1.8.0:**

- The bundled movement catalogue grows from 277 to 606 records, with 1027 aliases (LIB-02): kettlebell, dumbbell and band accessory work, push-up, plank and core variants, glutes and calves, cable and machine staples, warm-up drills, stretches and yoga poses.
- The voice packs record every alias that is no abbreviation, about 1400 clips a pack instead of 300 (AUD-10).
- An abbreviation is said in full with its record's clip, and a household's own record of a bundled name plays the bundled clip (AUD-10, AT-41).
- A new bundled record takes the id the app gives a household record of that name, so the two merge.
- The packs render side by side, one process each (`scripts/render-cues.py`).
- New equipment names: Trap Bar, Dip Bars, Suspension Trainer, Stability Ball, Foam Roller, Cable Machine, Leg Press Machine, Leg Extension Machine and Leg Curl Machine.
- Fixed: an import preview opened before the library had loaded showed workouts already in the library as New and would have imported them a second time. Its rows were worked out once, when it opened. They now follow the library (SHR-04).

**New in 1.8.1:**

A review of the whole codebase in eight areas (engine and compiler, household server and formats, the device's data layer, the training view and its sound, the app shell, the editor and master data, the settings, and the build, release and tests), and its fixes. The commits name each one.

- Hand-over (ENG-15): a storage connection WebKit closed after a sleep is opened anew, and Continue here checks storage before it claims a session.
- Saving (LIB-02, DAT-03): the editor saves at the revision it opened, kept with its draft, so a newer one saved elsewhere is a conflict; an untouched editor leaves no draft; a new workout avoids every bundled and archived id.
- Offline (DAT-02): a second queued edit keeps the first one's expected revision, a lost answer is not a conflict, and the request timeout covers the body.
- Engine (ENG-05): Previous in the rest after a capped, finished or block section restarts the rest and keeps the score; the host drops a Done or Finish within 0.4 s of a new step; system pauses cross a due boundary first.
- Sound (AUD-01, AUD-02): voice loads that race keep the voice chosen last, failed lists and clips are asked for again, Paused is said once, and the horn holds the clock only while it can sound.
- Master data (LIB-02, LIB-06): merges undo whole and keep merged records hidden, the movement form edits records as stored, and names in the singular find their record.
- Settings (DAT-12): settings sync field by field; chosen colours are tinted to read at 4.5:1 on every depth; the timer ring goes up to 24 px.
- Server and formats: ids of up to 120 characters on every route, a session list that pages behind its last row, restore limits above what a household can gather, and packs read in any shape.
- Release: the manifest waits for the static site, the build cache lives in the registry, the candidate image is smoke-tested over HTTPS, and a flaky browser test fails CI.

**New in 1.8.2:**

- The editor's movement list follows the width of its card, not of the window. Both lanes of a movement share one cell, and Work and Done by stand in a line under them instead of in columns of their own, which had made a pair's list wider than its card and put the row's buttons under the summary. A list too narrow for its lanes side by side stacks them: below 580 px for two lanes, below 480 px for one.
- A movement's target and load stand side by side only where each has 190 px (a solo movement on a desktop or an upright iPad, UI-29), so a kind or unit select always shows its word.
- The card that says a block is done leaves by itself after four seconds, like the card that names a block, and both are as wide as what they say (UI-24).

**New in 1.9.0:**

- A phone as a remote for a running session (ENG-16, AT-42, issue #4): Done, Switch, Pause, Resume, Start next block and the round counter from a second device, which shows what the running device shows and never takes the session over. Server shape only.
- The running device offers the remote's address as a QR code. One new build dependency draws it, `uqr` 0.1.3 (MIT, no dependencies of its own, no install script), bundled into the page; its published file was read in full before it was added and is pinned by its hash in the lockfile.
- The server relays the remote through event streams and stores nothing of it: no migration.
- The voice says the next movement before the countdown: “Next. Kettlebell Rows.” while a timed movement leads straight into the next, and again at the end of a rest of 30 s or more (AUD-03, AT-43, issue #19). It is scheduled on the audio clock to end a second before the “three” and is left out where it does not fit. A new preference, `announceNext`, switches it off.
- The next movement comes in early (UI-34, AT-44, issue #20): ten seconds before a timed movement ends, the focus view shows the next stations, marked as next, and the movement under way as a line. One rule decides it for the screen and the voice (`apps/web/src/next-up.ts`). A new preference, `earlyNext`, switches it off; the remote keeps the movement under way.
- A pair with the same movement hears it once: “Both. Arm Circles.” (AUD-04, issue #18). The voice packs record one more cue, `both`, 18 in all; a pack rendered before lacks it and is completed by `npm run cues:generate`, which renders only what is missing.
- The browser suite runs what a change reaches. The Check workflow chooses the tests from the changed files and the import graph, starts no browser job for a commit no browser loads, and runs the projects as jobs side by side; the whole suite runs every Monday, on a manual run, and inside every release, which no longer accepts an earlier green Check. The static projects leave out the 44 layout tests the server shape already measures, and the screenshot pass is listed with `SCREENS=1` only: 780 listed tests instead of 1416.

**New in 1.9.1:**

- An EMOM hears “Next.” and sees the next interval (AUD-03, UI-34): before the countdown of every interval, or at once after an early Done, never twice; the stage brings the next interval in once its work is reported done.
- A movement that comes again unchanged is neither announced nor shown as next, in a timed movement or an interval: 1.9.0 said “Next. Wall Balls.” into more wall balls.
- A session that has ended is never offered as interrupted (ENG-12): its end is noted at once in `localStorage` (`openwod.ended.v1`), since a page closed in that moment never finishes removing the checkpoint. Found by a Check that failed once in Chromium.
- Browser tests wait for the screen of the address they went to (`waitsForItsScreen`), the browser install on a runner leaves out package sources it does not need and tries three times, and a release runs what its tagged commit changes since the last green Check of `main` instead of the whole suite.
- No migration.

**New in 1.10.0 (on `main`, not yet released):**

- The household server has a login (NFR-09, API-04, DEP-20, UI-35, DAT-15, AT-45 to AT-47, issue #21): with `ADMIN_USERNAME` and `ADMIN_PASSWORD` set, every device signs in once as a member of the household. Without them it runs open as before.
- The two variables name the admin. The admin adds members under Settings → Members and switches four permissions for each: Edit the library, Fix the logbook, Household settings and Download backups. Restore and the members are an admin's alone, and training, logging and reading every member's.
- A running session never waits for a sign-in, and nothing that waits to go up is lost over one: the outbox, a changed setting, the live checkpoint and a remote's answers are held and go after the next sign-in.
- A member without Household settings changes settings for their own device only.
- No new dependency: scrypt, the tokens, the cookie and the limiter are Node's own and the server's.
- SQLite schema version 5 (`accounts and sign-ins`). An image of 1.9.x refuses it, so going back needs the pre-migration backup.
- A test scope named `login-…` is a household with the login on (docs/development.md).
- The design and the decisions behind it are in [docs/plans/household-login.md](docs/plans/household-login.md).
- Athletes (LIB-10, LIB-11, ENG-17, DAT-16, DAT-17, API-05, UI-36 to UI-38, AT-48 to AT-52, issues #5, #7, #8 and #12): the people of the household who train, with or without a login, behind an Athletes icon in the header and each with a page of their own. On a server an account links to one athlete (Settings → Members, Trains as).
- Who trains is remembered per device and shown beside every Start, which stays one tap. A session keeps it from its start through a reload, a recovery and a hand-over, and the logbook names it, filters by it and assigns it to sessions logged before.
- A workout's page shows each athlete's best, last results and trend per scored block. A block is compared by the work it compiles to, so editing it starts its bests anew and saving it again does not.
- A levelled load shows the level the lane's athlete chose, a percentage shows as the weight it comes to from their one-rep max, and a solo station shows its athlete's amount.
- The logbook downloads as a CSV file, for the household in Settings → General and per athlete on their page.
- With no athlete the app is as it was: the lanes of the settings, no lineup, sessions that name nobody.
- SQLite schema version 6 (`athletes, who trained, block signatures`) and JSON export format version 2. IndexedDB stays at version 3, so a page loaded before the upgrade keeps storing its session (NFR-13).
- The remote (ENG-16) is drawn like the training view: the pulse, the colour marks, the rest's and the pause's colour and the timer ring, from the household's settings. The running device sends the stretch of time they follow with its clock.
- The header has a fourth action, and on a phone the wordmark is a size smaller to make room for it.
- The line under the title of the settings page is one line in every section, so the sections and cards below never move.
- The background drifts (UI-39): two soft lights in the accent go round slowly behind every page but the training views and the remote, and stand at rest under reduced motion. A test build holds them at rest unless a test asks for the drift (`window.__openwodDrift`), so the browser suite does not pay for lights that a runner without a graphics card would draw in every frame.
- A newer release is told (UI-40, DEP-21, API-06, AT-53, issue #30): the household server asks GitHub once a day for the latest release (`RELEASE_CHECK=false` leaves that out), and the library and the settings say so in a dialog with the way to the notes, Remind me later and Dismiss. Never in the training view, never under a hand that types, and to admins only where there is a login. The answers are a device's own.
- Left out of this release by decision: a sessions-per-week chart, estimating a max from logged sets (no load is logged), and bests on the finish screen.
- The design, with what was built otherwise than planned, is in [docs/plans/athletes.md](docs/plans/athletes.md).

**Schema and storage versions today.**

- Workout model `schemaVersion` 2, workout file `formatVersion` 3 (`openwod.workout`), pack `formatVersion` 1, JSON export `formatVersion` 2 (version 1, from before athletes, still restores).
- SQLite schema version 5: migration 2 added household settings, migration 3 (`deleted sessions`) the `deleted_sessions` tombstone table, migration 4 (`live sessions`) the `live_sessions` table of ENG-15, migration 5 (`accounts and sign-ins`) the `accounts` and `sign_ins` tables of NFR-09, and migration 6 (`athletes, who trained, block signatures`) the `athletes` table, the columns `athletes`, `athlete_a`, `athlete_b` and `signatures` of `sessions`, and `accounts.athlete_id` (DAT-16).
- IndexedDB version 3, which adds the `deletedSessions` store to version 2's `workouts`, `master` and `sessions`. Since 1.10.0 the `master` store holds the athletes as a second row, and the `meta` store the changes to athletes that wait to go up, under `athlete-ops` (DAT-16).
- Editor drafts live in `localStorage` under `openwod.drafts.v2` since 1.5.3, moved once from `openwod.drafts.v1`.
- The quick timer's numbers live in `localStorage` under `openwod.quick-timer.v1`, in this browser only.
- The stations' zoom lives in `localStorage` under `openwod.stage-zoom.v1`, in this browser only (UI-33).
- The sessions that ended on this device without a record, the last twenty, live in `localStorage` under `openwod.ended.v1` since 1.9.1 (ENG-12).
- A session's checkpoint keeps the block's time of each counted round (the laps of UI-30) as an optional field, so a checkpoint of an earlier build still restores.
- An image of 1.9.x or older refuses a database migrated to version 5 or 6, so going back needs the pre-migration backup the server writes under `/data/backups/`.
- The sign-in state of a device lives in `localStorage` under `openwod.account.v1`, and the settings a member keeps for one device under `openwod.preferences.own` (DAT-15).
- Who trains on a device lives in `localStorage` under `openwod.lineup.v1`, with the account that stored it (UI-36).

**Open gates on the user's side.**

- Two real household workouts: one automatic paired circuit and one mixed manual and timed session.
- The physical-device checklist (`docs/device-checklist.md`), AT-18 and the real-device parts of AT-13.

**Next.**
The workout generator, planned and not started: a rule-based, deterministic and offline Generate button on the New workout page that fills the editor from the household's own movement catalogue.
Its requirement will be **BLD-13**, appended after BLD-12 when the code starts, and "workout generation by AI" in section 2.2 stays deferred.
The design is in [docs/plans/workout-generator.md](docs/plans/workout-generator.md).
The faster browser suite is built, except for more local workers, which were never measured: see "New in 1.9.0" and [docs/plans/faster-browser-suite.md](docs/plans/faster-browser-suite.md).
Recorded voices for a household's own movement names, rendered by the server, are issue #17.
Every other idea is a GitHub issue with the `enhancement` label (`gh issue list --label enhancement`).

**Standing decisions and constraints.**

- The user tags and releases. Since 16 November 2026 Claude may commit finished, verified work on `main` by itself, as co-author, and does not push.
- Release images are built by the GitHub release workflow, and a local multi-architecture push is an emergency exit only. The workflow also creates the GitHub Release and never overwrites an existing one.
- No runtime cloud service, no analytics and no cloud AI (NFR-11).
- The login is switched on by the admin variables and off without them (DEP-20). Accounts are household members, and athlete profiles stay a separate thing (section 6.2): an account links to one athlete, and an athlete needs no account (LIB-10).
- An athlete is changed by small repeatable operations, never as a whole record, and a session's lineup is fixed at its start like its start time (LIB-10, ENG-17).
- The server is authoritative and each device is a cache with an outbox. Session events ride along with the finished session rather than streaming, and only the running session's checkpoint is mirrored to the server for a hand-over (ENG-15). The remote (ENG-16) is relayed between open connections and never stored.
- Local browser tests run with `--project=firefox --project=webkit`, since headless Chromium fails locally while CI uses Chromium; `npm run test:e2e:changed` and `npm run test:e2e:area` run what a change reaches. A push runs the browser tests its changes reach, every Monday and every manual run run them all, and a release runs what its tagged commit changes since the last green Check of `main`, which for a commit of version and notes is nothing (docs/development.md, "Running what a change reaches" and "Cutting a release"). Push the work, wait for green, then tag. Temporary specs go in `tests/e2e/zz-*.spec.ts` and are deleted afterwards.
- Timing is verified under the injected clock and by the production smoke, and the real-duration 60-minute run is no release gate.
- Bundled workouts stay at revision 1. They wait for Ready unless they prescribe a rest or a straight continuation, and never have both a rest and a Ready gate (`workouts/README.md`).
- Workout titles, block titles, movement names and equipment names are in Title Case, notes and descriptions in sentence case.
- The interface says "block" and "movement", while the code, the API and the files keep `section` and `slot`.
- Collections and programs (LIB-03) are one concept named Collections, with one collection per workout.
- Movement records carry no loads, and loads live on the prescriptions.
- The first 277 bundled records keep the ids they shipped with (`push-up` for Push-Ups). A record added from 1.8.0 on has the slug of its name as its id (`diamond-push-ups`), which is the id the app gives a household's own record of that name.
- A session counts as done when it finishes or reaches 80 % of a timed or capped workout.
- The working title is gone for good, and `npm run check` guards against its return.
- Requirement IDs are never renumbered. New ones are appended after the highest: the next free IDs are API-07, AUD-12, BLD-18 (BLD-13 reserved for the generator), DAT-18, DEP-22, ENG-18, LIB-12, MOD-06, NFR-15, SHR-08, UI-41 and AT-54.
- Out of scope: teams of three or four athletes, celebrity or Australian voices, and default loads on movement records.
- Markdown style: one sentence per line and no semicolons.

# 16 Open risks

| Risk | Treatment |
| - | - |
| A device voice is inadequate | The recorded voice packs ship with the app and boundary beeps stay local and precise. Device speech only reads a name that has no clip. |
| Long prescriptions do not read at two metres | Short names, reflow at every width and a preflight warning for crowded blocks. The physical two-metre test (AT-18) is pending. |
| Approaching the iPad for handoffs is inconvenient | A large Switch control, the keyboard, and a phone as a remote (ENG-16). |
| Hidden-app behaviour on mobile surprises users | Explicit auto-pause and the Interrupted flag, with no lock-screen guarantee. Physical mobile checks are pending. |
| Independent athlete progress is requested later | Athlete and completion policies stay explicit, and truly independent timelines stay deferred. |
| A database migration breaks rollback | A consistent pre-migration backup and the documented image and database rollback (DEP-12). |
| The browser evicts the static shape's library | Keep data on this device (`navigator.storage.persist()`) and the JSON backup with restore (DAT-10, DAT-11). |
| A long block does not fit a short frame | Rack & Run AMRAP 25, a seven-row AMRAP block, still scrolls on a short landscape frame (52 px at 1180×796) with the clock at its minimum. A two-column list is issue #13. |
| Pair workouts are tight on small phones | At 375×667 and below, rows still press together for pair workouts where each athlete has a Done button. |
| A hand-over copy outlives its session | A session too short to count that ends offline keeps its row on the server until it expires after 12 hours, so other devices offer it meanwhile. Discard in the library removes it. |

# 17 Source references

Sources establish terminology and platform/deployment constraints. Workout semantics, numeric targets, default policies, and release scope in this specification are product requirements.

- **S1 — CrossFit terminology:** [CrossFit Terms Explained](https://www.crossfit.com/essentials/crossfit-terms-explained). AMRAP, EMOM, chipper and scaling vocabulary.

- **S2 — HYROX format:** [HYROX Doubles Rulebook 2026/27](https://maintain.hyrox.com/rulebooks/HYROX_RulebookDoubles_EN.pdf), concept and race structure. Specific competition prescriptions remain external, versioned data.

- **S3 — Wake lock:** [MDN Screen Wake Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API). Secure-context and active-document constraints.

- **S4 — Speech:** [MDN Web Speech API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API). Speech synthesis interfaces and device-provided voices.

- **S5 — Portainer Git deployment:** [Add a new stack](https://docs.portainer.io/user/docker/stacks/add) and [Inspect or edit a stack](https://docs.portainer.io/user/docker/stacks/edit).

- **S6 — Portainer volume paths:** [How Relative Path Support works in Portainer](https://docs.portainer.io/advanced/relative-paths).

- **S7 — Image publishing:** [GitHub documentation on publishing Docker images](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images).

Reference review date: 26 October 2026. Recheck platform support and deployment documentation when selecting implementation versions.
