# Bestmove

A small floating pawn that stays on your screen. Open any page or app with a chess board, tap the pawn, and it shows your best move on itself, like g5→f7, and follows the game. Tap again to stop.

**[Open the website](https://clleb.github.io/bestmove/)** · [Windows app](https://github.com/cLLeB/bestmove/releases/latest/download/Bestmove-Windows-Setup.exe) · [Android app](https://github.com/cLLeB/bestmove/releases/latest/download/Bestmove-Android.apk)

| | Website | Windows app | Android app |
|---|---|---|---|
| Follow a game | no | tap the pawn | tap the pawn |
| Details, or one answer | paste, drop or share a screenshot | right click the pawn | hold the pawn |
| Engines | Stockfish 19 (light build) | Stockfish 19 + Reckless 0.9 | Stockfish 19 + Reckless 0.9 |
| Needs | any current browser | Windows 10 or 11 | Android 11 or newer |

## Fair play

Made for learning, puzzles, bots, videos and finished games. Using help in a live game against a person is cheating, and chess sites close accounts for it. The app does nothing to hide itself.

## Privacy

Everything runs on your own device. Screenshots are read in memory and never saved or sent. The Android app has no internet permission and cannot read text or typing.

## How it works

1. **Find the board** (`core/finder.js`). Where four squares meet, the shades form a pattern that flips sign from crossing to crossing, 7 by 7 times. Almost nothing else on a screen does that, whatever the colours.
2. **Read the pieces** (`core/reader.js`, `core/net.js`). A 0.4 MB network names each square. The result is forced to be a possible position, and printed coordinates and piece placement tell which way up the board is.
3. **Think** (`core/verdict.js`). Both engines search at the same time. If they agree, that is the answer. If not, each judges both moves as winning chances. Stockfish's move is only replaced when Stockfish itself, looking again, finds the other move about as good and the average of both is better.
4. **Follow the game** (`core/track.js`). In live mode a tiny thumbnail of the board is compared a few times a second. Only when something moved is the board read again, and the move that was played, or the marked squares of the last move, tell whose turn it is. While it is your turn the engines go on thinking for a few seconds, and only a clearly better move replaces the first answer.

## Build

```
node build.mjs                                  # website and widget pages, into dist/
node tests/serve.mjs                            # preview the website on http://localhost:5231
cd windows && npx tauri build                   # Windows installer
node android/build.mjs                          # Android APK
```

The apps need the engine programs, which are not kept in this repository:

| File | From |
|---|---|
| `engines/win/stockfish.exe` | [Stockfish 19](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19), `stockfish-windows-x86-64-universal.zip` |
| `engines/win/reckless.exe` | [Reckless 0.9.0](https://github.com/codedeliveryservice/Reckless/releases/tag/v0.9.0), `reckless-windows-avx2.exe` |
| `engines/android/stockfish` | Stockfish 19, `stockfish-android-arm64-universal.tar.gz` |
| `engines/android/reckless` | Reckless 0.9.0 source, unmodified, built with `android/engine/reckless.sh` |

Tests: `node tests/live.mjs` plays a game on a pretend screen with the real reader and engines, `bash tests/windows/run.sh <folder>` drives the real Windows app on a hidden desktop, `node tests/android/live.mjs <adb> <device>` plays against the real Android app.

The board reader is trained in `vision/` on boards drawn with the open piece sets of [lichess](https://github.com/lichess-org/lila).

## Credits and licences

Bestmove is free software under the [GPL-3.0](LICENSE).

- [Stockfish](https://github.com/official-stockfish/Stockfish), GPL-3.0. Browser build: [stockfish.js](https://github.com/nmrugg/stockfish.js), GPL-3.0.
- [Reckless](https://github.com/codedeliveryservice/Reckless), AGPL-3.0, unmodified, shipped as a separate program.
- [chess-cv](https://github.com/S1M0N38/chess-cv), MIT. Starting point of the board reader.
- [chess.js](https://github.com/jhlywa/chess.js), BSD-2-Clause.
- Pieces by [Colin M.L. Burnett](https://en.wikipedia.org/wiki/User:Cburnett), GPL-2.0 or later.
