# Picking up an Astra session

Codex and Claude work from the same scores. The player gives the musical direction and decides which takes to keep. Use this file for decisions that would otherwise disappear with the conversation. [The renderer guide](README.md) has setup instructions and a [map of the instrumental and keyboard parts](README.md#find-the-parts).

## Start with the released sound

The five entries in [`RELEASES`](render.py) correspond to [Astra Originals](../public/songs/Astra%20Originals/). The pack is the listening reference. `Astra Lab` is a local collection of experiments and can be a symlink. Check the target before writing. A fresh clone includes the released recordings, all the scores and the [stepper tools](../skills/stepmania-stepper/SKILL.md).

- **Night Crossing** ships V2. Render `night-crossing` for the current mix or `night-crossing-v1` for the first one. Both have 2,805 arrows and the same offset. V2 stages [the base](night-crossing/) then [the changed parts](night-crossing-v2/). Edit the last file present in that order. Changes to a shared file affect both arrangements.
- **What Remains** ships V2. Its continuous synth and orchestral approach informed *Night Crossing* V2. Changes to [instrument.py](engine/instrument.py), [reeds.cpp](engine/reeds.cpp) or [the string library](engine/strings/) deserve a check on both songs.
- **Sunshower** ships the Resonance Mix. Preserve the alignment of the piano and cello interlude. [solo_score.py](sunshower/solo_score.py) carries both music and gestures. **Pocket Change** is a short test of swing and live articulations. **Slipstream** is the quickest full render without Apple samples.

## Menu theme

*Night Shift* is the approved menu theme. The 32 bars in `v1.1.0` felt repetitive. The new cut opens with the bass riff, drops to keys at 0:32, brings back the drums at 0:48 and moves the filtered intro to 1:20 so its pickup leads back to the riff at 1:36.

The Lyria take played at 126 BPM. Two extended breaks were cut by hand before stretching to 120 BPM and tuning C4 to 256 Hz for the welcome sting. The edited WAV stays in the local SFX cache. A fresh generation will produce a different arrangement. The decoded MP3 has 48 bars, 100 ms of padding on each side and its first beat at 128 ms. Check the beat in each section as well as the seam when changing takes.

## What the player responded to

| Feedback | Musical decision to try | Listen or play here |
| --- | --- | --- |
| Piano sounds synthetic and disconnected | Let velocity, damper timing, sympathetic resonance and release tails shape a phrase. Let a common tone ring across the change. | *Night Crossing* at 3 min 34, then the voice at 3 min 48. Compare [keys.py](night-crossing-v2/keys.py) with [soundboard.py](night-crossing-v2/soundboard.py). |
| A drop feels like a cut | Take out the kick and low bass while one melodic line carries through. Offset the return of the other voices. Preserve the lift when the low end arrives. | *What Remains*, bar 151 has no arrows while the instruments continue. Bar 152 returns at 4 min 21. See [steps.py](what-remains/steps.py) and [tests.py](what-remains/tests.py). |
| A long build needs more emotional contrast | Introduce one motif, pass it between players, then reharmonize or answer it. Give each return a different register, counterline or bass entry. | *Night Crossing* passes F–E–D–A from piano to voice and lead. Compare the three returns at bars 80, 176 and 216. [performance.py](night-crossing-v2/performance.py) shapes the line. [harmony.py](night-crossing-v2/vocals/harmony.py) leaves room for it. |
| The steps sound like filler | Choose the foreground instrument first. Map vocal syllables and rests closely. A quiet build can use a brief two-key hold on a sustained accent. Save fast streams for clearly audible runs. | [Night Crossing](night-crossing/steps.py) uses K D S L for the opening figure. [What Remains](what-remains/steps.py) keeps the melody under the same fingers as the backing changes. |

These are starting points for a new song. Write a short phrase map before coding. For each section record the bar, what the listener follows, what changes on the next repeat and where the hands rest. The usual target is keyboard dance-single, S D / K L, Hard 11. Adapt to the request. The score uses zero-based bars and sixteenths. Use each piece's own timing function for absolute seconds. The first beat can follow a lead-in.

## Iterate without losing the comparison

1. Record the baseline commit and pick one passage that exposes the issue. For a mix revision keep the chart fixed so the same gesture tests both versions. For new music, sketch the melody, harmony and rhythmic accents before arranging the instruments. Write the playable gestures against those events.
2. Render into a fresh directory. A chart-only pass leaves existing audio untouched. A normal pass can leave an earlier `master.wav` in place. Keep full renders out of the shipped folder until the take is selected.

```sh
work=$(mktemp -d)
uv run music/render.py night-crossing --output "$work" --master
take="$work/night-crossing"
node --import tsx skills/stepmania-stepper/scripts/check-chart.mjs "$take/song.sm"
```

3. For a playable draft, copy only `song.sm`, `music.ogg` and `jacket.png` into a new, unique local song folder under `public/songs/<local pack>/`. Run `npm run scan-songs` and reload the game. Read the two IDs from the generated manifest. Check that the passage boundaries let holds finish. If the timelines differ, audition the versions separately.
4. Ask for feedback on the shortest useful passages. For example, on a machine with the archived V1 in Astra Lab, [compare the three Night Crossing drops](http://localhost:3000/stepmania99/?song=Astra%20Originals%2FNight%20Crossing&diff=Hard&compare=Astra%20Lab%2FNight%20Crossing%20V1&review=295.94-326.5,130.28-155,365.5-401.5). B switches mixes, R repeats and Enter advances. Review mode keeps records untouched.
5. Separate the musical review from the mechanical checks. For a batch, use a fresh reviewer with the audio, chart and intended difficulty. Ask for a timestamp, a concrete audible cue and one thing worth keeping. Report which portions were actually heard or played. Autoplay and level measurements alone cannot establish the feel.

## Release a selected mix

For a mix-only update, keep the public folder, title, difficulty, preview, offset and `song.sm` unchanged. The folder and difficulty identify the record. Update the renderer along with the pack. Use the release title, `Astra Originals` album, version tag and numbered artwork generated from the new mix. Check sample credits. Keep sound banks, solo stems, personal paths and third-party recordings local.

Run the following from the repo root with a fresh full render in `$take` and the selected recording in `$approved`. The example promotes *Night Crossing*. [check_mix.py](check_mix.py) compares the two song directories read-only, including the decoded audio at native rate. The Lab chart may have a different title. Investigate any other mismatch before copying.

```sh
pack='public/songs/Astra Originals/Night Crossing'
python3 music/check_mix.py "$approved" "$take" &&
  cmp "$pack/song.sm" "$take/song.sm" &&
  cp "$take/music.ogg" "$take/jacket.png" "$pack/"
```

For a new song, add its sources, release entry, artwork palette and credits. Include its chart, update the pack inventory in [the integration test](../tests/integration/astra-originals.test.ts) and adjust the cover numbering. A chart revision needs its own playtest and a deliberate decision about record identity.

- Run `python3 music/test_render.py`, `npx vitest run`, `npx tsc --noEmit` and `npm run build`. For shared engine work, follow the [full audio comparison](README.md#verify-all-recordings). A missing bank still allows chart checks. State which audio tests ran.
- Inspect the staged paths and the ZIP contents. [Pages](../.github/workflows/deploy.yml) packages the tracked pack on a push to main. After publication, verify the live ZIP serves the selected mix.
- Leave the next session a short note here or in the commit explaining the passage, the feedback, the change, what was preserved and how it was verified. Distinguish an experiment from an approved release. Update the existing notes when a new choice supersedes an old one.
