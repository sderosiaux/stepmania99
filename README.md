<p align="center"><img src="build/icon.png" width="128" alt="StepMania 99 icon"></p>

<h1 align="center">StepMania 99</h1>

<p align="center">
  A StepMania-style rhythm game that plays <b>your own song packs</b>, judges every arrow to the millisecond,<br>
  and throws you into a battle royale with up to 8 players.
</p>

<p align="center">
  <a href="https://sderosiaux.github.io/stepmania99/"><b>Play in the browser</b></a> ·
  <a href="#desktop-app">Desktop app</a> ·
  <a href="#controls">Controls</a> ·
  <a href="docs/decisions.md">How the timing works</a>
</p>

<p align="center"><img src="docs/media/hero.webp" alt="Gameplay: neon receptors, freeze arrows, Marvelous judgments" width="900"></p>

Every screenshot here comes from the game itself, on a real chart (*Music Of The Primes*, Hard 12), played by a bot that sends real key events with a human amount of error.

## Your songs

[Astra Originals](public/songs/Astra%20Originals/) includes five original tracks and their Hard 11 keyboard charts. [Play Night Crossing](https://sderosiaux.github.io/stepmania99/?song=Astra%20Originals%2FNight%20Crossing&diff=Hard&play=1) or [download the pack for StepMania and OutFox](https://sderosiaux.github.io/stepmania99/astra-originals.zip). Extract the ZIP into your `Songs` folder.

The [music generator and scores](music/README.md) include both arrangements of *Night Crossing*. The pack plays V2. The [workshop guide](music/WORKSHOP.md) explains how to develop and review a mix with Codex or Claude. Rebuild all six charts with `python3 music/render.py all --chart-only`.

<img src="docs/media/select.webp" alt="Song select with density graph, last run's errors and a practice section">

Point it at a StepMania or OutFox `Songs` folder and every pack shows up: 945 songs in 18 packs here. The desktop app rescans the folder in about 120 ms once it has a cache. `.sm` and `.ssc` files are read with the game's own parser, so a song in the list is a song you can play.

On the density graph, red and blue ticks mark where your last run broke (misses, N.G. freezes, boos, goods). Drag across the graph to pick a section, and `S` opens it in Practice. The groove radar and the stats beside it tell you what kind of chart you're about to face before the music starts.

## Judged on the key press, not the frame

<img src="docs/media/gameplay.webp" alt="Gameplay with two freeze arrows, a Perfect and a 39 combo">

Each key press is judged at the timestamp the browser gives the event, mapped onto the audio clock **as heard**, after the output latency. The frame rate never touches a judgment. Windows are StepMania's J4: 22.5 / 45 / 90 / 135 / 180 ms, with DDR-style freezes, rolls that need re-tapping, and mines.

The meter under the life bar shows how far into the song you are. The pacemaker on the right compares you, point for point, with your personal best (or an AA if you have none yet). The receptors glow like the freeze bodies, in two styles (Neon tube, Hologram).

Under the pacemaker is the best grade you can still get, were every arrow left a Marvelous, and how far you have held it against your best on this chart. AAAA goes with the first Perfect, AAA with the first Great. The results and the song list mark where each one went.

## Classic or highway

<img src="docs/media/highway.webp" alt="Highway view: arrows coming down a receding lane">

`P` tilts the playfield into a highway that recedes toward the sun. `V` switches to Focus: no bloom, no particles, only arrows.

The line of light on the rail is the music. It leaves waves behind it, over the water and then the city, and the longer your combo, the more of them there are.

## Results

<img src="docs/media/results.webp" alt="Results: AA grade, timing histogram, early/late per direction, run map">

The grade is the least interesting part. You get the timing spread, your early/late tendency per arrow direction, your accuracy on singles, jumps, 4ths, 8ths and 16ths, and a run map showing where the life bar dipped. If you are far early or late run after run, more than a habit explains, the screen offers to center the judge on you. The arrows and the music stay where they are.

## Practice

`S` asks how precise you want to be, on the whole song or on the section you dragged across the graph. Loop plays it over and over, whatever you hit. Hidden does the same with arrows that vanish before they arrive: you keep the beat in your head and finish without them. They go sooner and sooner as long as you stay Perfect, and come back a little when you lose the thread. Perfect and Marvelous hold you to that judgment, the way to AAA and AAAA: the first arrow below it stops everything and tells you by how many milliseconds you missed it. The chart runs back to the last checkpoint, with the combo you had there, and you play the passage again, as many times as it takes. Hold one at the first try and the next checkpoint is twice as far; get stuck and it comes closer.

At the end you see your longest hold, how often an arrow gets away and the 8 bars where most of them do. `Enter` drills those.

## Progress

`E` shows whether you are getting closer to the arrows. Each song you play to the end puts a dot on the curve of its level: how many milliseconds off your hits were, early or late. Songs you set a record on before are there too, worked out from their scores. Five steps go from 12 ms on easy songs to 6.5 ms on level 10–11, where an AAAA is no longer luck. Hold one for three days in a row and the next one opens. The first also wants 64 beats held in silence on Tempo, in the arcade.

Under the curve are five exercises for the day. Keep a beat in silence. Take one song, learn it by heart, without its arrows and then with Marvelous or nothing, and go for its AAAA. Play one you have not learned. `Enter` starts the next one. The game picks the songs, and `C` picks another.

## Battle royale

Up to 8 players in a room. Every 15 combo sends an arrow to a rival, and theirs show up on your field flashing red and white. Last one standing wins; if several make it to the end, the highest score does. Rooms are joined by code or by link.

## Jukebox

<img src="docs/media/jukebox.webp" alt="Jukebox playing a song on its own">

`J` shuffles the songs you're looking at and lets the game play them on its own. `←` `→` to go back and forth, `⌫` to drop a song you never want to hear again (it remembers), `U` to undo, `F` to keep one in your favorites.

## Controls

| Where | Keys |
|---|---|
| Playing | Arrows or `S` `D` `K` `L`. USB dance pads and gamepads work too. |
| In a song | `Esc` pause, then `Enter` resume after a 3-2-1 or `R` restart from the top · `V` effects on/off |
| Song select | `↑` `↓` song · `←` `→` difficulty · `PgUp` `PgDn` pack (level or play count, in those orders) · `G` order by pack, level, my level, most played (the songs played, once there is one) or favorites (`Shift+G` from pack) · `F` mark a favorite · `/` search, `lv:12`, `lv:10-12` or `lv:12+` for levels · `Enter` play · `A` autoplay · `S` practice (loop, hidden arrows, Perfect or Marvelous) |
| Options | `O` options panel · `-` `=` speed · `,` `.` rate · `[` `]` offset · `C` calibrate · `P` view · `T` assist clap · `N` no hands · `X` no mines · `R` receptors · `H` hit ms · `B` dance pad setup |
| Elsewhere | `E` progress · `F` on the results screen marks the song a favorite · `J` jukebox · `M` multiplayer · `L` copy a link to this chart · hold `Tab` to fast-forward the menus |

**Calibrate before anything else.** `C` plays a clap; tap along with your eyes closed. It measures your offset from the audio alone, since a visual cue would add display lag to the number. On Bluetooth headphones expect 100 ms or more, and calibrate again when you switch outputs.

Then it shows you arrows against the claps, and you line them up by eye. The game already draws arrows a few frames ahead, by what it measures your screen to be late.

**A ✓ means a song is in sync with its own audio.** Many charts are 10 or 20 ms off their music, and some are 50. The game listens to each song, and when it can tell within a millisecond where the beat really is, it moves the arrows there. The first time, the desktop app goes through your whole library behind the song list. An offset you gave a song yourself always wins.

No hands (`N`) turns 3- and 4-arrow rows into jumps. No mines (`X`) takes the mines out. Runs with either still set records.

### Review a chart

Add `&review=2.5-14,29-39` to a song link copied with `L`. Pick up to nine passages in seconds from the start of the audio. To compare another edit of the same recording, append `&compare=Pack%2FOld` using its encoded song ID. The second chart defaults to the same difficulty. Add `&compareDiff=Challenge` to pick a different one.

Click a passage or press its number. Each passage loops with a two-second lead-in and saves no record. Press `B` to switch edits at the same passage, `R` to restart, `Enter` to advance on the first edit or `Esc` to exit.

## Run it

### In the browser

```bash
npm install
ln -s "/Applications/OutFox/Songs/Some Pack" public/songs/   # any StepMania pack folder
npm run dev                                                   # http://localhost:3000/stepmania99/
```

`npm run dev` rescans `public/songs` on every start. The [online build](https://sderosiaux.github.io/stepmania99/) ships with Astra Originals, Arcade and the Virtual Test Lab drills. Find more packs on [StepMania Online](https://stepmaniaonline.net/) and [Zenius-I-vanisher](https://zenius-i-vanisher.com/).

Try the [Astra keyboard charts and A/B passages](charts/README.md) with matching local recordings. The [StepMania Stepper skill](skills/stepmania-stepper/SKILL.md) includes the tools used to write and check them.

### Desktop app

Download it from the [latest release](https://github.com/sderosiaux/stepmania99/releases/latest): a `.dmg` for Mac (Apple Silicon and Intel), an installer for Windows, an AppImage for Linux. It runs offline, keeps playing when the window is hidden (handy for the jukebox), and starts the audio without waiting for a key press.

The builds are not signed, so the first launch takes one more step:

- Mac: open the app once, then System Settings → Privacy & Security → Open Anyway
- Windows: More info → Run anyway
- Linux: `chmod +x` the AppImage

The app ships with the songs of the online build. For your own packs, list their `Songs` folders in `library.json`, which the first launch creates:

```json
{ "songDirs": ["D:/StepMania/Songs", "D:/More packs"] }
```

| | `library.json` is in | |
|---|---|---|
| Mac | `~/Library/Application Support/StepMania 99/` | starts with `/Applications/OutFox/Songs` |
| Windows | `%APPDATA%\StepMania 99\` | write paths with forward slashes |
| Linux | `~/.config/StepMania 99/` | |

Every release is built on GitHub, and each build has to start before it is published. Only the Mac build has been played so far: if Windows or Linux misbehaves, [open an issue](https://github.com/sderosiaux/stepmania99/issues).

```bash
npm run app          # runs it from source
npm run app:dist     # builds release/mac-arm64/StepMania 99.app
git tag v1.2.3 && git push origin v1.2.3   # builds and publishes a release
```

### Multiplayer and tests

```bash
npm run dev:all      # game + multiplayer server on ws://localhost:3001
npm test
```

Sound effects and announcer lines ship in `public/sfx/`. The game plays them offline. To rebuild individual cues, install FFmpeg and run `node scripts/generate-sfx.mjs --only ui-move,ui-select`. Synth effects use no API. Fresh voice takes and menu music use `GEMINI_API_KEY`, and regenerating the assist clap uses `ELEVENLABS_API_KEY`. The shared crowd sample lives in `scripts/sfx/`. Add `--reprocess` to reuse cached takes when available. Missing takes are generated and may use API credits.

Why the clock, the judge and the renderer are built the way they are: [docs/decisions.md](docs/decisions.md).

## License

MIT
