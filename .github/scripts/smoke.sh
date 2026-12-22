#!/usr/bin/env bash
# Install the APK on the emulator, open it, and save what Android logged.
set -u
PKG=com.hosteltag.ar
adb install -r app.apk
for p in CAMERA BLUETOOTH_SCAN BLUETOOTH_CONNECT BLUETOOTH_ADVERTISE; do
  adb shell pm grant $PKG android.permission.$p || true
done
adb logcat -c
adb shell am start -n $PKG/.MainActivity
sleep 30
RUNNING=0
if adb shell pidof $PKG >/dev/null; then RUNNING=1; echo "APP STILL RUNNING"; else echo "APP NOT RUNNING"; fi
adb logcat -d > logcat.txt || true
adb exec-out screencap -p > screen.png || true
echo "----- crash lines -----"
grep -nE "FATAL EXCEPTION|AndroidRuntime|ReactNativeJS|Exception|Error:" logcat.txt | grep -v "W/System" | head -120 || true
[ "$RUNNING" = 1 ] || { echo "Smoke test failed: the app crashed or closed on start-up"; exit 1; }
