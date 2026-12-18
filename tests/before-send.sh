#!/usr/bin/env bash
# Checks a CI-built test APK before it is sent to the owner's phone.
# Each check comes from a mistake that already reached the phone once (see CHECK-BEFORE-SENDING.md).
#
#   bash tests/before-send.sh <new.apk> <the APK sent last time>
#
# Needs: Android SDK build-tools (aapt2, apksigner), adb, and a running emulator.
# The emulator's copy of the test app is uninstalled and replaced.
set -u
export MSYS_NO_PATHCONV=1
NEW=${1:?new APK}
PREV=${2:?the APK sent last time}
PKG=com.norrawitro.nassistant.test
CERT=69a960b532984beaf5df2af59240871836542367d5269c931374a987efc8d2ab
SDK=${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}
BT=$(ls -d "$SDK"/build-tools/* | tail -1)
ADB="$SDK/platform-tools/adb"
APKSIGNER="$BT/apksigner"; [ -f "$APKSIGNER.bat" ] && APKSIGNER="$APKSIGNER.bat"
winpath() { command -v cygpath >/dev/null && cygpath -w "$1" || echo "$1"; }
fails=0
ok()   { echo "PASS $1"; }
bad()  { echo "FAIL $1"; fails=$((fails+1)); }
badging() { "$BT/aapt2" dump badging "$(winpath "$1")" | head -1; }
field() { sed -n "s/.* $2='\([^']*\)'.*/\1/p" <<<"$1"; }

nb=$(badging "$NEW"); pb=$(badging "$PREV")
[ -n "$nb" ] && [ -n "$pb" ] || { echo "FAIL could not read the APK files"; exit 1; }
nv=$(field "$nb" versionCode); pv=$(field "$pb" versionCode); nn=$(field "$nb" versionName)

# 1. Test build package (the owner works only with the test build).
[ "$(field "$nb" name)" = "$PKG" ] && ok "1. package is $PKG" || bad "1. package is $(field "$nb" name), not $PKG"

# 2. File name carries the version (n-assistant-test-1.0.N.apk).
[ "$(basename "$NEW")" = "n-assistant-test-${nn%-test}.apk" ] && ok "2. file name carries version $nn" \
  || bad "2. file name $(basename "$NEW") does not match version $nn"

# 3. Signed with the release key, like every APK already on the phone ("package invalid" / "conflicts" otherwise).
c=$("$APKSIGNER" verify --print-certs "$(winpath "$NEW")" 2>/dev/null | sed -n 's/.*SHA-256 digest: //p' | head -1)
[ "$c" = "$CERT" ] && ok "3. release key ${CERT:0:8}" || bad "3. signed with ${c:-nothing}, not the release key"

# 4. Not a debug build.
man=$("$BT/aapt2" dump xmltree --file AndroidManifest.xml "$(winpath "$NEW")" 2>/dev/null)
if [ -z "$man" ]; then bad "4. could not read the APK's manifest"
elif grep -qE "debuggable[^=]*=(true|\(type 0x12\)0xffffffff)" <<<"$man"; then bad "4. the APK is debuggable (a debug build)"
else ok "4. not a debug build"; fi

# 5. Newer than the last APK sent (an older one is refused as a downgrade).
[ "${nv:-0}" -gt "${pv:-0}" ] && ok "5. versionCode $nv is newer than $pv" || bad "5. versionCode $nv is not newer than $pv"

# 6. Installs over the last APK sent, as on the phone.
"$ADB" uninstall "$PKG" >/dev/null 2>&1
"$ADB" install "$(winpath "$PREV")" >/dev/null 2>&1 || bad "6. could not install the previous APK on the emulator"
out=$("$ADB" install -r "$(winpath "$NEW")" 2>&1 | grep -E "Success|Failure|failed" | tail -1)
updated=0
[[ "$out" == Success* ]] && { ok "6. installs over the previous APK"; updated=1; } || bad "6. update refused: $out"

# 7. The app starts and does not crash in its first 8 seconds.
if [ $updated = 0 ]; then bad "7. not checked: the new APK is not installed"; else
"$ADB" logcat -c
"$ADB" shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 8
pid=$("$ADB" shell pidof "$PKG" | tr -d '\r')
crash=$("$ADB" logcat -d -b crash | grep -c "$PKG")
[ -n "$pid" ] && [ "$crash" = 0 ] && ok "7. starts without a crash" || bad "7. not running or crashed (pid='$pid', crash lines $crash)"
fi

# 8. No data files saved under the old wrong name ("….json.md", "… (N).md"); the e2e checks R4-1..3 cover the
#    data file itself. A "ข้อมูล N-assistant (1).json" is normal after a reinstall (Android keeps the old file apart).
files=$("$ADB" shell ls /sdcard/Documents/N-assistant/ 2>/dev/null | tr -d '\r')
dups=$(grep -cE "^ข้อมูล N-assistant\.json.*\.md$" <<<"$files")
[ "$dups" = 0 ] && ok "8. no data files under the old wrong name in Documents/N-assistant" \
  || bad "8. $dups data files under the old wrong name (….json.md) in Documents/N-assistant"

echo
[ $fails = 0 ] && echo "All checks passed. Still do the phone-only checks in CHECK-BEFORE-SENDING.md." \
  || echo "$fails check(s) failed: do not send this APK."
exit $fails
