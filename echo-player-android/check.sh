#!/usr/bin/env bash
set -euo pipefail
mkdir -p checks
trap 'adb logcat -d -b crash > checks/crash.txt; adb logcat -d -s chromium AndroidRuntime MediaPlayer >checks/player.txt; adb shell dumpsys media_session > checks/session.txt' EXIT
adb install Echo.apk
adb shell am start -W -n local.echoplayer.android/.MainActivity
sleep 9
adb exec-out screencap -p > checks/home.png
adb shell uiautomator dump /sdcard/echo.xml
adb pull /sdcard/echo.xml checks/home.xml
# Select the second recommendation (included audio sample when there is one release).
adb shell input tap 540 485
sleep 4
adb exec-out screencap -p > checks/mini.png
adb shell dumpsys media_session > checks/initial.txt
adb shell input tap 310 1980
sleep 2
adb exec-out screencap -p > checks/player.png
adb shell input keyevent KEYCODE_SLEEP
sleep 24
adb shell dumpsys media_session >checks/background.txt
adb shell input keyevent KEYCODE_MEDIA_PAUSE
sleep 2
adb shell dumpsys media_session >checks/paused.txt
adb shell input keyevent KEYCODE_MEDIA_PLAY
sleep 3
adb shell dumpsys media_session >checks/resumed.txt
adb shell pidof local.echoplayer.android
for f in initial background resumed; do
  grep -E 'state=PlaybackState.*state=(PLAYING|3)' "checks/$f.txt"
done
grep -E 'state=PlaybackState.*state=(PAUSED|2)' checks/paused.txt
