# Astra keyboard charts

Four original dance-single Hard 11 charts for S D / K L. These are local play files. Only the step data is versioned. Each chart uses the exact recording listed below. The difficulty is an estimate for keyboard play.

## Install

Copy a song folder from [Astra](Astra/) into your local `Songs/Astra` pack. Keep any existing versions in their own folders. Put your matching audio next to the simfile under the indicated name. For the web player, expose the pack under `public/songs` as described in the [setup guide](../README.md#in-the-browser) and run `npm run scan-songs` if the dev server is already running. The desktop app reads its configured Songs directories.

| Artist | Song | File | Seconds | BPM | SHA-256 of recording |
| --- | --- | --- | ---: | ---: | --- |
| KI KI | [Don't Stop](Astra/Dont%20Stop/) | `music.ogg` | 298.597 | 143 | `5cd9532ead7de28ad1ad816e88cea5aa8aa8daa682e02651329a113502b12d42` |
| C-CLAYS | [Retrospective Kyoto](Astra/Retrospective%20Kyoto/) | `music.mp3` | 160.836 | 117 | `4304beda91f894f5e15eabd1a6535d5eff4179fed1f0783bc09558f7cde30d4d` |
| -45 | [Aci-L](Astra/Aci-L/) | `music.mp3` | 145.223 | 162 | `da546d96ec621e556e01eb33cc5962225d2220ab0ab741925896551f238520c1` |
| Eiffel 65 | [My Console](Astra/My%20Console/) | `music.mp3` | 124.944 | 129.987 | `bb1e9f42a314fd79510d93399bd000369976e17c4c5b060992053c1c5a488763` |

## Play the comparisons

These links use the local web player on port 3000. The A/B links also require the listed pack at the same song ID. The reference charts come from the packs and stay in the local library. Press a number to choose a passage, B to swap charts, R to replay, Enter to advance and Esc to exit. The original charts can use mines and three-key chords. Player options still apply.

| Full chart | Passages | Reference | What to listen for |
| --- | --- | --- | --- |
| [Don't Stop](http://localhost:3000/stepmania99/?song=Astra%2FDont%20Stop&diff=Hard&play=1) | [A/B · 2 cuts](http://localhost:3000/stepmania99/?song=Astra%2FDont%20Stop&diff=Hard&review=119.05-134.97,159.3-175.95&compare=State%20of%20Trance%2FDon%27t%20Stop&compareDiff=Medium) | State of Trance · Medium 11 | Vocal echoes over a sustained pad, then the paired holds giving way to the snare roll. |
| [Retrospective Kyoto](http://localhost:3000/stepmania99/?song=Astra%2FRetrospective%20Kyoto&diff=Hard&play=1) | [A/B · 2 cuts](http://localhost:3000/stepmania99/?song=Astra%2FRetrospective%20Kyoto&diff=Hard&review=112.75-120.38,33.97-45.14&compare=Community%20Keyboard%20Megapack%20-%20Volume%204%2F%28Codcrile%29%20retroaspective%20kyoto&compareDiff=Hard) | Community Keyboard Megapack - Volume 4 · Hard 11 | Two short breaks in the drums under a sustained synth, then the pickup out of the piano break. |
| [Aci-L](http://localhost:3000/stepmania99/?song=Astra%2FAci-L&diff=Hard&play=1) | [A/B · 2 cuts](http://localhost:3000/stepmania99/?song=Astra%2FAci-L&diff=Hard&review=22.18-36.43,94.76-108.11&compare=Definitive%20Keyboard%20Megapack%2FAci-L%20%28Killers%29&compareDiff=Hard) | Definitive Keyboard Megapack · Hard 13 | The pad takes over from the arpeggio, then the bell melody comes down the keyboard. |
| [My Console](http://localhost:3000/stepmania99/?song=Astra%2FMy%20Console&diff=Hard&play=1) | [A/B · 3 cuts](http://localhost:3000/stepmania99/?song=Astra%2FMy%20Console&diff=Hard&review=9.05-23.91,49.69-58.81,85.93-94.92&compare=Super%20Simfile%20Song%20Pack%2FMy%20Console&compareDiff=Challenge) | Super Simfile Song Pack · Challenge 9 | Vocal pickups into the riff, the paired holds in the build, then the vocal returning without drums. |

## How the charts were checked

Each draft was made from the recording and isolated stems, critiqued independently and revised before consulting the corresponding pack. A final pass compared the same musical phrases by audio time. For example, the level 13 Aci-L chart leaves much more space in the break than the first level 11 draft. The revised version holds the chords first and brings the arpeggio back with one free hand.

The [authoring skill](../skills/stepmania-stepper/SKILL.md) includes the transcription, hand movement and comparison tools. Run `npx vitest run tests/integration/astra-charts.test.ts` to check the simfiles without audio. The tests exercise the parser, note limits and the judge at three playback rates. They cannot assess feel or recording sync.
