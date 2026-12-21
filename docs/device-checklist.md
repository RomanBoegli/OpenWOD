# Device checklist

Automated tests cover WebKit, Firefox and Chromium engines on a desktop.
The checks below need a real phone, tablet and speaker, and are run by a person before a release.
Record the device, OS version, browser and the result of each line in the release notes.

## Before you start

- Serve the release image through HTTPS on the home network.
- Open the app once, tap Test sound, and confirm the beep plays.
- Check Settings → General shows "Connected" and the server version.
- For the Login checks, set `ADMIN_USERNAME` and `ADMIN_PASSWORD` on the stack and add one member.

## Audio

- [ ] Beeps and the chosen voice play at the first boundary after Start, with the device's silent switch on and off.
- [ ] Reload the app and tap Start on a card: the button's icon turns for a moment, then Get ready, the movement names and the countdown come in the chosen voice and beep tone, not in the device voice.
- [ ] Go back and start another workout without a reload: its first movement names come in the chosen voice too.
- [ ] Voices keep playing while the screen is locked for a few seconds and after it is unlocked.
- [ ] A phone call or notification sound during a workout does not stop the clock, and cues resume afterwards.
- [ ] The two-metre test: the next movement is readable and the countdown is audible from the far side of the room with music playing at a normal level.
- [ ] In a session whose timed movements follow each other without a rest: “Next.” and the movement are heard before the countdown and end before the “three”, in each of the voices you use, and a pair with the same movement hears “Both” once.

## Screen and layout

- [ ] The player fills the screen in portrait and landscape without clipping, at the device's default text size and one size larger.
- [ ] Ten seconds before a timed movement ends, the next movement takes the stage with its Next tags: from two metres it is clear which is next and which is now, on the tablet and on the phone, and the clock has not moved.
- [ ] Turn the tablet mid-slot, both ways, in the browser and in the installed app: the layout follows at once, nothing scrolls, and the transport controls stay inside the ring.
- [ ] Screen wake lock keeps the display on for a whole 20-minute session ("Screen stays awake" in the player).
- [ ] Added to the home screen (iOS and Android): the app opens, plays audio after one tap, and keeps its data.
- [ ] Watch the library for half a minute on the iPhone and the iPad, in both themes: the two lights in the background move slowly and without steps or rings, typing in the search field and scrolling stay as smooth as before, nothing scrolls sideways, and the training view has no lights (UI-39).
- [ ] With Reduce Motion on in the system settings the lights stand still.

## Editor on a touch screen

- [ ] Type a movement name and tap a suggestion: it is picked, and the keyboard stays up.
- [ ] Choose Metres, delete the amount and type another: the kind stays and the field keeps the focus (AT-35).
- [ ] Type romanian deadlifts in lower case and leave the field: it reads Romanian Deadlifts, and it did not change while you typed (BLD-17).
- [ ] Focus a field on a phone: the page does not zoom.

## Interruptions and recovery

- [ ] Switch to another app mid-session and come back: the player is paused with "Paused · app was hidden" and resumes on Resume.
- [ ] Kill the browser mid-session and reopen the player: the recovery prompt shows the saved age, Resume restores the lane, round and clock.
- [ ] Open the same session in a second tab: the second one offers Take over, the first one stops controlling.
- [ ] Start a session on one device and open the app on another: the second one shows the running session with Continue here, and after Continue here and Resume the first one steps aside and names the device that continued (AT-34).
- [ ] Finish the session on the second device: it appears in the logbook exactly once, and neither device offers it any more.
- [ ] With a session running on the tablet, tap Remote there and scan the code with the phone's camera: the phone opens the remote, names the tablet and shows the movement (AT-42).
- [ ] Tap Done, Pause and Resume on the phone: the tablet follows within a moment, and the phone's clock stays within a second of the tablet's over a whole block.
- [ ] Lock the tablet's screen: the phone says the tablet is not listening. Unlock it and open the session: the phone's buttons work again without a reload.
- [ ] Lock the phone for a minute mid-session and unlock it: the remote shows the current movement within a few seconds, without a reload.
- [ ] Pause from the phone and wait longer than the tablet's auto-lock: its screen stays on, and Resume from the phone continues.
- [ ] Turn off Wi-Fi mid-session, finish, turn it on: the session appears in the logbook exactly once and the "changes waiting" pill clears.
- [ ] Put the phone in a pocket with the screen locked for two minutes: on unlock the session is paused or still running, never jumped ahead.

## Login

- [ ] Sign in on the iPhone, the iPad and the Mac: the password manager offers to save the sign-in, and fills it after Sign out (AT-45).
- [ ] Typing the username on a phone: no capital first letter, no correction, and the page does not zoom.
- [ ] Close the app and open it the next day: no sign-in is asked.
- [ ] Add the app to the Home Screen on an iPhone or iPad that is signed in in Safari: the installed app asks once, then stays signed in.
- [ ] With a session running on the tablet, scan the Remote code with a phone that never signed in: the sign-in comes first, then the remote (AT-42).
- [ ] As a member without Edit the library, on a phone: no New workout, no Import, and a workout's page offers Start and Export only (AT-46).
- [ ] As a member without Household settings, change the theme on the phone: the tablet keeps its own.
- [ ] Sign the member out everywhere from the admin's device while they train: their clock runs on, and after the workout the sign-in screen says one change waits. After the sign-in the session is in the logbook once (AT-47).
- [ ] Start the tablet with Wi-Fi off: the library shows and a workout starts, signed in as before.

## Athletes

- [ ] The header on the iPhone: the wordmark, the way back and four actions in one row, in portrait, on an inner page (UI-37).
- [ ] Add two athletes on the phone: the name field does not zoom the page, and the list shows them at once.
- [ ] On the tablet's ready screen, change who trains with wet hands and at arm's length: each name is hit at the first try, and picking the other lane's athlete swaps the two (UI-36).
- [ ] Start from a library card with one tap: the stations carry both names (AT-48).
- [ ] Mid-workout, tap a load with three levels and pick one, with wet hands: it shows alone, the clock does not stop, and nothing else on the stage moves (AT-52).
- [ ] Tap the chosen level again and pick another: the other levels come back in place.
- [ ] Continue the session on another device: the lanes keep their names there (AT-49).
- [ ] On an athlete's page on the phone, add a one-rep max of 62,5 with the phone's keypad (a comma, where the keypad has one) and pick the day: the max shows, and a percentage in a workout reads as a weight.
- [ ] Download the logbook as CSV on the iPhone and open it in Numbers: the dates, the names and the active time read as such, and no cell is a formula.
- [ ] With the tablet's Wi-Fi off, change an athlete's loads: it shows at once and is on the other device after the Wi-Fi is back.

## Household

- [ ] Save a workout on one device and see it on another within a reload.
- [ ] Download a backup from Settings → General on the phone and confirm the file arrives in the device's files.
- [ ] Clear the browser's site data on one device: the library returns from the server after a reload, and nothing synchronised is lost.
