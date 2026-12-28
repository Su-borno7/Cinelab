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
    stage = re.search(r"\bPLAYER_STAGE (extraction_done|source_effect|history_start|history_done|prepared|dispose)\b", line)
    if stage:
        print("PLAYER_STAGE " + stage.group(1))
    player_error = re.search(r"Playback error: (ERROR_CODE_[A-Z0-9_]+)", line)
    if player_error:
        print("player error " + player_error.group(1))
    for known in ("IllegalMergeException", "DecoderInitializationException", "UnrecognizedInputFormatException"):
        if known in line:
            print("known exception " + known)
    stages = re.search(r"\bTEST_STAGES ([a-zA-Z0-9_,]+)", line)
    if stages:
        print("TEST_STAGES " + stages.group(1))
    startup = re.search(r"\bTEST_STARTUP (extraction=\d+ requests=\d+ state=-?\d+ items=-?\d+ ready=(?:true|false))", line)
    if startup:
        print("TEST_STARTUP " + startup.group(1))
    diagnostic = re.search(r"\bTEST_DIAG (valid=(?:true|false) position=-?\d+ duration=-?\d+ state=\d+ playing=(?:true|false) playWhenReady=(?:true|false) error=(?:true|false) errorCode=[A-Z0-9_]+ cause=[A-Za-z0-9_$]+)", line)
    if diagnostic:
        print("TEST_DIAG " + diagnostic.group(1))
    if "FATAL EXCEPTION" in line:
        print("FATAL EXCEPTION (details redacted)")
    elif "ANR in com.cinelab.app.debug" in line:
        print("ANR in app")
    else:
        m = re.search(r"\bat (com\.(?:cinelab|lagradost)\.[\w.$]+\([\w.$]+:\d+\))", line)
        if m:
            print("at " + m.group(1))
' > "$out/logcat-sanitized.txt" || true
    # Only fixed text and allowlisted stack-frame locations are exposed as annotations.
    if [ -f "$out/hierarchy-seen" ]; then
      echo '::notice::UI Automator returned a nonempty hierarchy'
      if [ -f "$out/hierarchy-details.txt" ]; then
        while IFS= read -r line; do printf '::notice::%s\n' "$line"; done < "$out/hierarchy-details.txt"
      fi
    else
      echo '::warning::UI Automator did not return a nonempty hierarchy'
    fi
    if adb shell dumpsys window windows | grep -E 'mCurrentFocus|mFocusedApp' | grep -q 'com.cinelab.app.debug'; then
      echo '::notice::Cinelab has window focus'
    else
      echo '::warning::Cinelab does not appear to have window focus'
    fi
    if adb shell pidof "$app" >/dev/null 2>&1; then
      echo '::notice::Cinelab process is present at diagnostic capture'
    else
      echo '::warning::Cinelab process is absent at diagnostic capture'
    fi
    if grep -q '^FATAL EXCEPTION' "$out/logcat-sanitized.txt"; then
      echo '::warning::A fatal exception was recorded (process attribution unconfirmed)'
    fi
    { grep -E '^(PLAYER_STAGE |TEST_STAGES |TEST_STARTUP |TEST_DIAG |player error |known exception )' "$out/logcat-sanitized.txt" || true; head -n 12 "$out/logcat-sanitized.txt"; } | while IFS= read -r line; do
      printf '::notice::%s\n' "$line"
    done
  fi
  exit "$rc"
}
trap capture_failure EXIT
adb install -r "$RUNNER_TEMP/cinelab-apk/app-stable-debug.apk" >/dev/null
# API 34 otherwise opens the notification runtime-permission dialog over Home.
# This grant is limited to the disposable CI emulator and the declared permission.
adb shell pm grant "$app" android.permission.POST_NOTIFICATIONS
adb logcat -c
launch=$(adb shell am start -W -n "$app/com.cinelab.ui.CinelabActivity")
if ! grep -q 'Status: ok' <<< "$launch"; then
  echo '::error::CinelabActivity launch failed'
  exit 1
fi
# Poll an observable UI condition; uiautomator's device call controls the pace.
export app out
set +e
timeout 90 bash -c 'while :; do
  if ! adb shell pidof "$app" >/dev/null; then exit 42; fi
  adb shell uiautomator dump /sdcard/cinelab-window.xml >/dev/null 2>&1 || continue
  xml=$(adb shell cat /sdcard/cinelab-window.xml 2>/dev/null) || continue
  if [[ "$xml" == *"<hierarchy"* ]]; then
    touch "$out/hierarchy-seen"
    # Persist only booleans for a fixed allowlist, never raw hierarchy text.
    {
      for package in com.cinelab.app.debug com.android.systemui com.android.permissioncontroller com.google.android.permissioncontroller; do
        if grep -Fq "package=\"$package\"" <<< "$xml"; then
          printf "package %s present: yes\n" "$package"
        else
          printf "package %s present: no\n" "$package"
        fi
      done
      for label in Home Search Extensions Cinelab; do
        if grep -Fqi "$label" <<< "$xml"; then
          printf "known label %s present: yes\n" "$label"
        else
          printf "known label %s present: no\n" "$label"
        fi
      done
    } > "$out/hierarchy-details.txt"
  fi
  if grep -Fqi "Cinelab home screen" <<< "$xml"; then
    exit 0
  fi
done'
result=$?
set -e
if [ "$result" -ne 0 ]; then
  case "$result" in
    42) echo '::error::App process exited before the Home UI check completed' ;;
    124) echo '::error::Timed out waiting for the Home-screen accessibility marker' ;;
    *) echo '::error::Home UI check failed unexpectedly' ;;
  esac
  exit 1
fi
adb shell pidof "$app" >/dev/null
printf '%s\n' 'CinelabActivity launched and the Home-screen accessibility marker appeared.'

if [ "${RUN_PLAYER_TESTS:-0}" = 1 ]; then
  test_apk="$RUNNER_TEMP/cinelab-test-apk/app-stable-debug-androidTest.apk"
  if [ ! -f "$test_apk" ]; then
    echo '::error::Instrumentation APK is missing'
    exit 1
  fi
  adb install -r "$test_apk" >/dev/null
  # Raw instrumentation output is not uploaded: failure diagnostics are filtered
  # through the logcat allowlist above to avoid publishing arbitrary test data.
  raw="$RUNNER_TEMP/cinelab-instrumentation-raw.txt"
  set +e
  adb shell am instrument -w \
      -e class com.cinelab.ui.player.DesktopPlayerPlaybackTest \
      "$app.test/androidx.test.runner.AndroidJUnitRunner" > "$raw" 2>&1
  instrument_status=$?
  set -e
  if [ "$instrument_status" -ne 0 ] || ! grep -q '^OK (' "$raw" || grep -q 'FAILURES!!!' "$raw"; then
    # Retain exception class names and our own source locations only, never
    # assertion messages, URLs, request headers, or arbitrary test output.
    python3 - "$raw" > "$out/instrumentation-sanitized.txt" <<'PYCODE'
import re, sys
for line in open(sys.argv[1], encoding="utf-8", errors="replace"):
    stages = re.search(r"\bTEST_STAGES ([a-zA-Z0-9_,]+)", line)
    if stages:
        print("TEST_STAGES " + stages.group(1))
    startup = re.search(r"\bTEST_STARTUP (extraction=\d+ requests=\d+ state=-?\d+ items=-?\d+ ready=(?:true|false))", line)
    if startup:
        print("TEST_STARTUP " + startup.group(1))
    diagnostic = re.search(r"\bTEST_DIAG (valid=(?:true|false) position=-?\d+ duration=-?\d+ state=\d+ playing=(?:true|false) playWhenReady=(?:true|false) error=(?:true|false) errorCode=[A-Z0-9_]+ cause=[A-Za-z0-9_$]+)", line)
    if diagnostic:
        print("TEST_DIAG " + diagnostic.group(1))
    for marker in ("INSTRUMENTATION_FAILED", "INSTRUMENTATION_ABORTED", "Process crashed"):
        if marker in line:
            print("marker " + marker)
    if "signature" in line.lower() and ("match" in line.lower() or "sign" in line.lower()):
        print("instrumentation error mentions signing or signature matching")
    exception = re.search(r"\b((?:java|kotlin|androidx)\.[\w.$]*(?:Exception|Error))\b", line)
    frame = re.search(r"\bat ((?:com\.cinelab|androidx\.media3)\.[\w.$]+\([\w.$]+:\d+\))", line)
    if exception:
        print("exception " + exception.group(1))
    missing = re.search(r"(?:ClassNotFoundException:\s*|Failed resolution of:\s*L)([A-Za-z_$][A-Za-z0-9_.$/]*)", line)
    if missing:
        name = missing.group(1).replace("/", ".")
        if name.startswith(("okhttp3.", "okio.", "org.junit.", "kotlin.", "java.", "javax.")):
            print("missing class " + name)
    if frame:
        print("at " + frame.group(1))
PYCODE
    head -n 35 "$out/instrumentation-sanitized.txt" | while IFS= read -r line; do
      printf '::notice::%s\n' "$line"
    done
    echo '::error::Player instrumentation tests failed or produced no success result'
    exit 1
  fi
  echo '::notice::Player instrumentation tests passed'
fi
