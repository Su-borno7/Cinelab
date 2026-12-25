#!/usr/bin/env bash
# Executed inside android-emulator-runner. The APK comes from the build job.
set -euo pipefail
out="$RUNNER_TEMP/cinelab-smoke"
mkdir -p "$out"
app=com.cinelab.app.debug
capture_failure() {
  rc=$?
  if [ "$rc" -ne 0 ]; then
    adb exec-out screencap -p > "$out/failure.png" || rm -f "$out/failure.png"
    # Only allow fixed markers and Java stack-frame identifiers through. Exception
    # messages, URLs, headers, and arbitrary provider log lines are not retained.
    adb logcat -d -v brief | python3 -c '
import re, sys
for line in sys.stdin:
    if "FATAL EXCEPTION" in line:
        print("FATAL EXCEPTION (details redacted)")
    elif "ANR in com.cinelab.app.debug" in line:
        print("ANR in app")
    else:
        m = re.search(r"\bat (com\.(?:cinelab|lagradost)\.[\w.$]+\([\w.$]+:\d+\))", line)
        if m:
            print("at " + m.group(1))
' > "$out/logcat-sanitized.txt" || true
  fi
  exit "$rc"
}
trap capture_failure EXIT
adb install -r "$RUNNER_TEMP/cinelab-apk/app-stable-debug.apk" >/dev/null
adb logcat -c
launch=$(adb shell am start -W -n "$app/com.cinelab.ui.CinelabActivity")
if ! grep -q 'Status: ok' <<< "$launch"; then
  echo '::error::CinelabActivity launch failed'
  exit 1
fi
# Poll an observable UI condition; uiautomator's device call controls the pace.
export app
if ! timeout 90 bash -c 'while :; do
  adb shell pidof "$app" >/dev/null || exit 1
  adb shell uiautomator dump /sdcard/cinelab-window.xml >/dev/null 2>&1 || continue
  if adb shell cat /sdcard/cinelab-window.xml | grep -Eq "(text|content-desc)=\"Home\""; then
    exit 0
  fi
done'; then
  echo '::error::Home navigation did not appear while the process was alive'
  exit 1
fi
adb shell pidof "$app" >/dev/null
printf '%s\n' 'CinelabActivity launched and Home navigation appeared.'
