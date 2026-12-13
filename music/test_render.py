"""Check the score sources in isolation. Set ASTRA_RENDER_DIR to compare a full render to the pack."""

import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import check_mix
from render import ARCHIVE, RELEASES, SONGS

HERE = Path(__file__).resolve().parent
PACK = HERE.parent / "public/songs/Astra Originals"


class MixTests(unittest.TestCase):
    def test_compare_accepts_a_lab_title_but_rejects_changed_sound_or_timing(self):
        with TemporaryDirectory() as folder:
            lab, candidate = Path(folder) / "lab", Path(folder) / "pack"
            lab.mkdir()
            candidate.mkdir()
            text = (PACK / "Night Crossing/song.sm").read_text()
            (lab / "chart.sm").write_text(
                text.replace("#TITLE:Night Crossing;", "#TITLE:Night Crossing (V2);")
            )
            release = candidate / "song.sm"
            release.write_text(text)
            with patch.object(check_mix, "decoded_audio", return_value=(44100, 2, "hash")):
                self.assertEqual(check_mix.compare(lab, candidate), (44100, 2, "hash"))
            with patch.object(check_mix, "decoded_audio", side_effect=[(44100, 2, "a"), (44100, 2, "b")]):
                with self.assertRaisesRegex(ValueError, "Audio differs"):
                    check_mix.compare(lab, candidate)
            release.write_text(text.replace("#OFFSET:", "#OFFSET:1"))
            with self.assertRaisesRegex(ValueError, "Charts differ"):
                check_mix.compare(lab, candidate)
            with self.assertRaisesRegex(ValueError, "distinct"):
                check_mix.compare(lab, lab)


class RenderTests(unittest.TestCase):
    def check_charts(self, root):
        for slug, arrangement in RELEASES.items():
            folder = PACK / arrangement.title
            with self.subTest(chart=slug):
                self.assertEqual((root / slug / "song.sm").read_bytes(), (folder / "song.sm").read_bytes())
        self.assertEqual(
            (root / "night-crossing-v1/song.sm").read_bytes(), (root / "night-crossing/song.sm").read_bytes()
        )

    def test_night_crossing_release_uses_the_approved_overlay(self):
        self.assertEqual(RELEASES["night-crossing"], SONGS["night-crossing-v2"])
        self.assertEqual(RELEASES["night-crossing"].layers, ("night-crossing", "night-crossing-v2"))
        self.assertEqual(ARCHIVE["night-crossing-v1"].layers, ("night-crossing",))
        self.assertEqual(
            {entry.title for entry in RELEASES.values()},
            {path.name for path in PACK.iterdir() if path.is_dir()},
        )

    def test_scores_without_audio_tools(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            out = root / "Generated charts"
            cache = root / "cache"
            subprocess.run(
                [
                    sys.executable,
                    "-S",
                    HERE / "render.py",
                    "all",
                    "--chart-only",
                    "--output",
                    out,
                    "--cache",
                    cache,
                ],
                cwd=root,
                env=dict(os.environ, PATH="", PYTHONPATH=""),
                check=True,
            )
            self.assertFalse(cache.exists())
            self.assertEqual({item.name for item in out.iterdir()}, {*RELEASES, *ARCHIVE})
            for song in out.iterdir():
                self.assertEqual(list(song.iterdir()), [song / "song.sm"])
            self.check_charts(out)

    @unittest.skipUnless(
        os.getenv("ASTRA_RENDER_DIR"), "Set ASTRA_RENDER_DIR after rendering all arrangements"
    )
    def test_rendered_pack(self):
        root = Path(os.environ["ASTRA_RENDER_DIR"])
        self.check_charts(root)
        for slug, arrangement in RELEASES.items():
            folder = PACK / arrangement.title
            with self.subTest(audio=slug):
                self.assertEqual(
                    check_mix.decoded_audio(root / slug / "music.ogg"),
                    check_mix.decoded_audio(folder / "music.ogg"),
                )
        for slug in [*RELEASES, *ARCHIVE]:
            with self.subTest(jacket=slug):
                with (root / slug / "jacket.png").open("rb") as jacket:
                    self.assertEqual(jacket.read(8), b"\x89PNG\r\n\x1a\n")
        self.assertNotEqual(
            check_mix.decoded_audio(root / "night-crossing-v1/music.ogg"),
            check_mix.decoded_audio(root / "night-crossing/music.ogg"),
        )


if __name__ == "__main__":
    unittest.main()
