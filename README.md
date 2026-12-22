# hostel-tag-ar

A camera-and-Bluetooth tag game for hostels: random game windows, a gun HUD,
and hits confirmed by who is physically closest to where you're aiming.

**Current stage: practice mode.** The app opens on the combat screen: live
camera, crosshair, a first-person gun, FIRE, AIM (1.5× zoom), reload, three
guns, your health, and a distance radar.

How a shot works:

1. FIRE uses a round straight away (recoil, flash, vibration).
2. The phone takes a quick low-resolution photo and checks, on the device, for a
   person under the crosshair (Apple Vision on iPhone, Google ML Kit on
   Android). The photo is deleted straight after. No person → miss.
3. Bluetooth must report exactly one player within about 4 m. Two players at a
   similar distance → the shot is blocked.
4. On a hit, the shooter's phone puts "hit P-xxxx for 25" into its Bluetooth
   broadcast. The victim's phone hears it within about half a second, loses
   health, vibrates, and at 0 shows a 15-second respawn screen. No server is
   involved, so it only works between phones that are near each other, which
   they always are when one shoots the other.

The radar shows how far each nearby player is. Bluetooth cannot tell
direction, so the positions around the circle are not real directions.
Tap the Bluetooth chip at the top to open the test bench.

## What the test bench does

- Each phone broadcasts a random player id over Bluetooth LE (`P-3FA2`, etc.).
- Each phone lists the other players it hears, with signal strength (dBm) and
  an estimated distance.
- The top panel shows what a shot would do right now:
  - **TARGET P-xxxx**: exactly one player within 4 m and clearly closest → hit.
  - **TARGET UNCLEAR**: two players at similar distance → the shot is blocked
    (safer than killing the wrong person).
  - **NOBODY IN RANGE**: miss.
- **FIRE** vibrates and logs the result. **CALIBRATE 1 m**: hold another phone
  exactly 1 m away and press it, so distances match your phones.

## Test plan (do this before we build anything else)

Use at least one iPhone and one Android phone, with the app open on screen.

1. Two phones, open room: walk apart from 1 m to 8 m. Does the distance follow you?
2. Same, through one wall, and one floor apart. A player in another room
   should mostly show as out of range.
3. Three phones, two of them standing side by side 4 m away: does it say
   UNCLEAR instead of picking one at random?
4. Lock the iPhone: Android phones will probably stop seeing it. That's expected
   (see Known limits).

Write down what you saw for each. Those numbers decide the hit range and margin
in `src/proximity.ts` (`DEFAULT_HIT_RULES`).

## Install it on an Android phone (easiest)

Every push to `main` builds an APK on GitHub's servers (Actions tab, about 15 min).

1. On the phone, open the repo's **Releases** page and pick the newest *Test build*.
2. Tap `hostel-tag-test.apk` to download, then open it.
3. Allow your browser to install unknown apps when Android asks, then tap Install.
4. Open **Hostel Tag**, tap Start and allow *Nearby devices*.

With only one phone you'll see *NOBODY IN RANGE*: install it on a second phone to test.

## Build it yourself with Expo (needed for iPhone)

The app uses custom Bluetooth code, so it **cannot run in Expo Go**. You need
a test build, made in the cloud by Expo (no Mac needed).

You need a computer with [Node.js](https://nodejs.org) (LTS) and a free
[Expo account](https://expo.dev/signup). Then, in a terminal:

```bash
git clone https://github.com/shreyanshpatwa20/hostel-tag-ar.git
cd hostel-tag-ar
npm install
npx eas-cli@latest login
npx eas-cli@latest build --profile development --platform android
```

When it finishes (≈15 min), it prints a link and QR code. Open it on each
Android phone and install the APK.

For iPhone you need a paid Apple Developer account ($99/year). Then:

```bash
npx eas-cli@latest device:create
npx eas-cli@latest build --profile development --platform ios
```

`device:create` registers each tester's iPhone (they open a link on it). The
build is then installable on those iPhones.

Then start the code server on your computer and open the app on the phones
(same Wi-Fi):

```bash
npx expo start
```

The first time you build, Expo may ask you to change the app id
`com.hosteltag.ar` in `app.json` if someone else has taken it.

## Known limits

- **iPhone must stay open on screen.** When an iPhone app is in the background
  or locked, iOS hides its Bluetooth broadcast from Android phones. Players
  keep the game open during a window, as with most AR games.
- **Distance is rough.** Bluetooth signal jumps around with bodies, walls and
  pockets; expect ±50% indoors. The app takes the median of the last 2.5 s of
  readings to steady it.
- **No direction.** Bluetooth says how far, not which way. The finished game
  will also require the camera to see a person in the crosshair.

## Code map

| Path | What it is |
|---|---|
| `App.tsx` | Switches between the combat screen and the test bench |
| `src/screens/CombatScreen.tsx` | Camera + gun screen |
| `src/screens/BenchScreen.tsx` | Bluetooth test bench |
| `src/game/` | Guns, skins, combat rules (ammo, reload, damage, own health, respawn) and crosshair-to-photo maths (tested) |
| `src/components/` | Gun drawing, distance radar |
| `modules/person-detector/` | Our native module that finds people in a photo (Swift + Kotlin) |
| `patches/` | One-line patch so the Android camera preview can be magnified for AIM |
| `src/proximity.ts` | Signal smoothing, distance estimate, hit/blocked rules (tested) |
| `src/bluetooth.ts` | Permissions, scanning (`react-native-ble-plx`) and broadcasting |
| `modules/ble-beacon/` | Our own native module that broadcasts the player id (Swift + Kotlin) |

Developer commands: `npm test`, `npm run typecheck`.

## Roadmap

1. ✅ Bluetooth test bench (this)
2. ✅ Camera + gun screen (practice mode)
3. ✅ Person detection in the crosshair, hits reach the victim's phone over Bluetooth
4. Rooms, health, kills and respawn on Firebase; random game windows with push alerts
5. Gun locker and skins
