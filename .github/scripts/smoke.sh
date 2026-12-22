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
adb shell pidof $PKG && echo "APP STILL RUNNING" || echo "APP NOT RUNNING"
adb logcat -d > logcat.txt || true
adb exec-out screencap -p > screen.png || true
echo "----- crash lines -----"
grep -nE "FATAL EXCEPTION|AndroidRuntime|ReactNativeJS|Exception|Error:" logcat.txt | grep -v "W/System" | head -120 || true
