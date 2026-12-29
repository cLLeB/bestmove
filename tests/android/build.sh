# bash tests/android/build.sh <folder>: builds the pretend chess app used by the Android test
O=$1/board; SDK="${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}"; T="$SDK/build-tools/34.0.0"; J="$SDK/platforms/android-34/android.jar"; H=$(cd "$(dirname "$0")" && pwd -W)
rm -rf "$O"; mkdir -p "$O/classes" "$O/root/assets"; cp "$H/../fixtures/pieces-60px.rgba" "$O/root/assets/"
"$T/aapt2" link -o "$O/a.apk" -I "$J" --manifest "$H/AndroidManifest.xml" &&
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$J;$T/core-lambda-stubs.jar" -d "$O/classes" "$H"/src/*.java &&
java -cp "$T/lib/d8.jar" com.android.tools.r8.D8 --min-api 30 --lib "$J" --output "$O/root" $(find "$O/classes" -name '*.class') &&
jar uf "$O/a.apk" -C "$O/root" . && "$T/zipalign" -f 4 "$O/a.apk" "$O/b.apk" &&
{ [ -f "$1/test.jks" ] || keytool -genkeypair -keystore "$1/test.jks" -storepass testtest -alias t -keyalg RSA -validity 999 -dname CN=test 2>/dev/null; } &&
java -cp "$T/lib/apksigner.jar" com.android.apksigner.ApkSignerTool sign --ks "$1/test.jks" --ks-pass pass:testtest --out "$O/board.apk" "$O/b.apk" && ls -la "$O/board.apk"
