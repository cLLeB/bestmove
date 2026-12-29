# bash tests/windows/run.sh <scratch folder>: hidden start, test, stop. Ends only the copy it started.
S=$1; PORT=$((9500 + RANDOM % 400)); EXE=$(cygpath -w "$PWD/windows/target/release/bestmove.exe")
python tests/windows/launch.py "$EXE" "$S/wv$PORT" $PORT > "$S/launch.txt" 2>&1 &
sleep 1.5; PID=$(sed -n 's/^pid //p' "$S/launch.txt")
timeout 80 node tests/windows/app.mjs $PORT "$S/shots" 2>&1 | cut -c1-900
kids() { powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \"Name='stockfish.exe' or Name='reckless.exe'\" | Where-Object { \$_.ParentProcessId -eq $PID }).Count"; }
echo "engines running before the app is ended: $(kids)"
taskkill //PID $PID //F > /dev/null; sleep 1.5; echo "engines left after the app was ended by force: $(kids)"
