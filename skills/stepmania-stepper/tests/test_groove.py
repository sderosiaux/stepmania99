"""Run with uv run --with scipy python -m unittest discover -s skills/stepmania-stepper/tests."""
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from groove import SR, verify_alignment


class AlignmentTest(unittest.TestCase):
    def setUp(self):
        self.rng = np.random.default_rng(120)
        self.audio = self.rng.normal(0, .1, 9 * SR).astype('f')

    def test_silent_edges_with_independent_codec_noise(self):
        x = self.audio
        x[:SR] *= .00008
        x[-SR:] *= .00008
        noise = self.rng.normal(0, 1e-5, len(x))
        verify_alignment(x, [x * .4, x * .58 + noise])

    def test_drift_in_any_third(self):
        for third in range(3):
            with self.subTest(third=third):
                x = self.audio.copy()
                sl = slice(third * 3 * SR, (third + 1) * 3 * SR)
                x[sl] = np.roll(x[sl], round(.019 * SR))
                with self.assertRaisesRegex(ValueError, 'lag'):
                    verify_alignment(self.audio, [x])

    def test_silent_and_unrelated_audio_fail(self):
        silence = np.zeros_like(self.audio)
        with self.assertRaisesRegex(ValueError, 'No audible'):
            verify_alignment(silence, [silence])
        for y in (silence, self.rng.normal(0, .1, len(self.audio))):
            with self.assertRaisesRegex(ValueError, 'similarity'):
                verify_alignment(self.audio, [y])


class GroupingTest(unittest.TestCase):
    def test_three_beat_groups_use_audio_time_for_rows_and_references(self):
        from argparse import Namespace
        from contextlib import redirect_stdout
        from io import StringIO
        from unittest.mock import patch
        import groove

        dt = .125
        audio = np.zeros(3 * SR)
        start = round(12 * dt * SR)
        audio[start:start+1000] = np.random.default_rng(1).normal(0, .1, 1000)
        args = Namespace(audio=None, bpm=120, zero=0, beats_per_bar=3, start=1, stop=2,
                         stems=None, kick=None, hat=None, clap='1:0', threshold=.7,
                         rows=True)
        with patch.object(groove, 'mono', return_value=audio), patch.object(
            groove, 'read_rows', return_value=[[1.5, 2], [2.875, 1]]
        ), redirect_stdout(StringIO()) as out:
            groove.inspect(args)
        self.assertIn('1   1.500 x...........', out.getvalue())
        self.assertIn('X..........x  1→1 | 2→1', out.getvalue())
        self.assertIn('clap: 1 matches, 1 played, 1 chords', out.getvalue())
        args.clap = '0:12'
        with patch.object(groove, 'mono', return_value=audio), self.assertRaisesRegex(ValueError, '0–11'):
            groove.inspect(args)


class RecordingTest(unittest.TestCase):
    def test_rows_follow_the_recording_even_after_copying(self):
        import json
        from tempfile import TemporaryDirectory
        from groove import read_rows
        with TemporaryDirectory() as work:
            source, copy, other, data = [Path(work) / name for name in ('a', 'b', 'c', 'rows.json')]
            source.write_bytes(b'one')
            copy.write_bytes(b'one')
            other.write_bytes(b'two')
            data.write_text(json.dumps({'audio': str(source), 'rows': [[.5, 2]]}))
            for audio in (source, copy):
                self.assertEqual(read_rows(data, audio), [[.5, 2]])
            with self.assertRaisesRegex(ValueError, 'different audio'):
                read_rows(data, other)
