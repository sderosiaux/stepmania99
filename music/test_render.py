"""Check the score sources in isolation. Set ASTRA_RENDER_DIR to compare a full render to the pack."""

import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

HERE = Path(__file__).resolve().parent
PACK = HERE.parent / "public/songs/Astra Originals"
TITLES = ["Night Crossing", "What Remains", "Sunshower", "Pocket Change", "Slipstream"]
RELEASES = {title.lower().replace(" ", "-"): PACK / title for title in TITLES}


def decoded_hash(path):
    # Vorbis muxers can assign a fresh serial number on each run.
    return subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            path,
            "-map",
            "0:a:0",
            "-c:a",
            "pcm_f32le",
            "-f",
            "hash",
            "-hash",
            "sha256",
            "-",
        ]
    )


class RenderTests(unittest.TestCase):
    def check_charts(self, root):
        for slug, folder in RELEASES.items():
            with self.subTest(chart=slug):
                self.assertEqual((root / slug / "song.sm").read_bytes(), (folder / "song.sm").read_bytes())
        original = (root / "night-crossing/song.sm").read_bytes()
        second = (root / "night-crossing-v2/song.sm").read_bytes()
        self.assertEqual(second, original.replace(b"#TITLE:Night Crossing;", b"#TITLE:Night Crossing (V2);"))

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
            self.assertEqual({item.name for item in out.iterdir()}, {*RELEASES, "night-crossing-v2"})
            for song in out.iterdir():
                self.assertEqual(list(song.iterdir()), [song / "song.sm"])
            self.check_charts(out)

    @unittest.skipUnless(
        os.getenv("ASTRA_RENDER_DIR"), "Set ASTRA_RENDER_DIR after rendering all arrangements"
    )
    def test_rendered_pack(self):
        root = Path(os.environ["ASTRA_RENDER_DIR"])
        self.check_charts(root)
        for slug, folder in RELEASES.items():
            with self.subTest(audio=slug):
                self.assertEqual(decoded_hash(root / slug / "music.ogg"), decoded_hash(folder / "music.ogg"))
        for slug in [*RELEASES, "night-crossing-v2"]:
            with self.subTest(jacket=slug):
                with (root / slug / "jacket.png").open("rb") as jacket:
                    self.assertEqual(jacket.read(8), b"\x89PNG\r\n\x1a\n")
        self.assertNotEqual(
            decoded_hash(root / "night-crossing-v2/music.ogg"),
            decoded_hash(root / "night-crossing/music.ogg"),
        )


if __name__ == "__main__":
    unittest.main()
