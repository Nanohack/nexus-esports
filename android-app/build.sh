#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_SDK_ROOT:?Set ANDROID_SDK_ROOT}"
TOOLS="$ANDROID_SDK_ROOT/build-tools/35.0.0"
PLATFORM="$ANDROID_SDK_ROOT/platforms/android-35/android.jar"
TEMP="$(mktemp -d)"
trap 'rm -rf "$TEMP"' EXIT
mkdir -p "$TEMP/res/values" "$TEMP/gen" "$TEMP/classes" "$TEMP/dex" "$TEMP/assets" output
cp res/values/styles.xml "$TEMP/res/values/"
for entry in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  density="${entry%:*}"; size="${entry#*:}"
  mkdir -p "$TEMP/res/mipmap-$density"
  inkscape ../favicon.svg -w "$size" -h "$size" -o "$TEMP/res/mipmap-$density/ic_launcher.png"
done
curl -fSL https://dl.google.com/dl/android/maven2/androidx/browser/browser/1.8.0/browser-1.8.0.aar -o "$TEMP/browser.aar"
curl -fSL https://repo.maven.apache.org/maven2/org/eclipse/jdt/ecj/3.38.0/ecj-3.38.0.jar -o "$TEMP/ecj.jar"
(cd "$TEMP"; echo '2d6167b33bf6a064c37501501543702349e850ac62c732d1efa4e71063675456  browser.aar' | sha256sum -c; echo '97c566b120009c203a2fc8b291f4a9adbc171cf1ccb70f06f6b4e1828c00ce8e  ecj.jar' | sha256sum -c)
python3 - "$TEMP" <<'PY'
from zipfile import ZipFile, ZIP_DEFLATED
from io import BytesIO
from pathlib import Path
import sys
p=Path(sys.argv[1])
with ZipFile(p/'browser.aar') as aar, ZipFile(BytesIO(aar.read('classes.jar'))) as src, ZipFile(p/'ipc.jar','w',ZIP_DEFLATED) as dest:
    for n in src.namelist():
        if n.startswith('android/support/customtabs/') and n.endswith('.class') and '/trusted/' not in n:
            dest.writestr(n,src.read(n))
PY
"$TOOLS/aapt2" compile --dir "$TEMP/res" -o "$TEMP/compiled.zip"
"$TOOLS/aapt2" link -I "$PLATFORM" --manifest AndroidManifest.xml --java "$TEMP/gen" -o "$TEMP/resources.apk" "$TEMP/compiled.zip"
java -jar "$TEMP/ecj.jar" -source 1.8 -target 1.8 -proc:none -bootclasspath "$PLATFORM" -cp "$TEMP/ipc.jar" -d "$TEMP/classes" $(find src "$TEMP/gen" -name '*.java')
"$TOOLS/d8" --min-api 23 --lib "$PLATFORM" --output "$TEMP/dex" $(find "$TEMP/classes" -name '*.class') "$TEMP/ipc.jar"
cp "$TEMP/resources.apk" "$TEMP/unsigned.apk"
(cd "$TEMP/dex"; zip -q ../unsigned.apk classes.dex)
cp /usr/share/common-licenses/Apache-2.0 "$TEMP/assets/ANDROIDX-LICENSE.txt"
printf '%s\n' 'Includes AndroidX Browser 1.8.0 custom tabs IPC interfaces, copyright The Android Open Source Project, licensed under Apache License 2.0.' 'Source: https://dl.google.com/dl/android/maven2/androidx/browser/browser/1.8.0/browser-1.8.0-sources.jar' > "$TEMP/assets/ANDROIDX-NOTICE.txt"
(cd "$TEMP"; zip -q unsigned.apk assets/ANDROIDX-{LICENSE,NOTICE}.txt)
"$TOOLS/zipalign" -f 4 "$TEMP/unsigned.apk" output/nexus-unsigned.apk
echo 'Aligned unsigned APK: android-app/output/nexus-unsigned.apk'
