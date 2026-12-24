#!/usr/bin/env bash
# Install the APK on the emulator, open it, check it keeps running, then fire
# a few shots and check the camera preview is still moving afterwards.
set -u
PKG=com.hosteltag.ar
adb install -r app.apk
for p in CAMERA BLUETOOTH_SCAN BLUETOOTH_CONNECT BLUETOOTH_ADVERTISE; do
  adb shell pm grant $PKG android.permission.$p || true
done
adb logcat -c
adb shell am start -n $PKG/.MainActivity
sleep 45
RUNNING=0
if adb shell pidof $PKG >/dev/null; then RUNNING=1; echo "APP STILL RUNNING"; else echo "APP NOT RUNNING"; fi

python3 -m pip install --quiet pillow >/dev/null 2>&1 || pip install --quiet pillow
tap_text() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml ui.xml >/dev/null 2>&1
  if XY=$(python3 .github/scripts/tap_text.py ui.xml "$1"); then echo "tap '$1' at $XY"; adb shell input tap $XY; else echo "could not find '$1' on screen"; fi
}
shot() { adb exec-out screencap -p > "$1"; }
live() { python3 .github/scripts/camera_live.py "$1" "$2"; }

FROZEN=0
if [ "$RUNNING" = 1 ]; then
  # Home -> Nearby -> warm-up, which opens the camera.
  tap_text "play nearby"; sleep 3
  tap_text "warm up"; sleep 15
  if ! adb shell pidof $PKG >/dev/null; then RUNNING=0; echo "APP NOT RUNNING after opening the game"; fi
fi
if [ "$RUNNING" = 1 ]; then
  # Wait (up to 30 s) until the camera picture is moving, so the freeze check means something.
  for i in $(seq 1 10); do
    shot a1.png; sleep 1.5; shot a2.png
    BEFORE=$(live a1.png a2.png)
    python3 -c "import sys;sys.exit(0 if float(sys.argv[1])>1 else 1)" "$BEFORE" && break
    sleep 1.5
  done
  # FIRE is 84 dp from the right and bottom edges.
  read W H < <(python3 -c "import struct;d=open('a1.png','rb').read();print(*struct.unpack('>II',d[16:24]))")
  DENS=$(adb shell wm density | tr -dc '0-9\n' | tail -1)
  X=$(( W - 84 * DENS / 160 )); Y=$(( H - 84 * DENS / 160 ))
  echo "screen ${W}x${H} density $DENS, tapping FIRE at $X,$Y"
  for i in 1 2 3; do adb shell input tap $X $Y; sleep 0.6; done
  sleep 3
  shot b1.png; sleep 1.5; shot b2.png
  AFTER=$(live b1.png b2.png)
  sleep 8
  shot c1.png; sleep 1.5; shot c2.png
  LATER=$(live c1.png c2.png)
  sleep 10
  shot d1.png; sleep 1.5; shot d2.png
  LAST=$(live d1.png d2.png)
  adb shell pidof $PKG >/dev/null && echo "app running at the end" || echo "APP NOT RUNNING at the end"
  adb shell dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity" | head -2
  echo "CAMERA CHANGE before firing: $BEFORE, 3 s after: $AFTER, 12 s after: $LATER, 24 s after: $LAST"
  python3 -c "import sys;sys.exit(0 if float(sys.argv[1])<0.3 else 1)" "$LATER" && echo "NOTE: camera picture was still for a moment 12 s after firing"
  # Frozen = still at 24 s. A still moment at 12 s that recovers is reported but not fatal.
  if python3 -c "import sys;b,a,l,z=map(float,sys.argv[1:]);sys.exit(0 if b>1 and (a<0.3 or z<0.3) else 1)" "$BEFORE" "$AFTER" "$LATER" "$LAST"; then
    FROZEN=1; echo "CAMERA FROZE AFTER FIRING"
  fi
  python3 -c "import sys;sys.exit(0 if float(sys.argv[1])>1 else 1)" "$BEFORE" || echo "WARNING: emulator camera was not live before firing; freeze check is not meaningful"
  cp b1.png screen.png
fi

adb logcat -d > logcat.txt || true
echo "----- crash lines -----"
grep -nE "FATAL EXCEPTION|AndroidRuntime|ReactNativeJS|CameraX|Camera2|ExpoCamera|PersonDetector|Exception|Error:" logcat.txt | grep -iv "GCM-GMS\|constellation\|AiAi\|Conscrypt\|NearbyDiscovery" | head -150 || true
[ "$RUNNING" = 1 ] || { echo "Smoke test failed: the app crashed or closed on start-up"; exit 1; }
[ "$FROZEN" = 0 ] || { echo "Smoke test failed: camera preview froze after firing"; exit 1; }
