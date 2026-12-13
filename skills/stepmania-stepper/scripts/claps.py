#!/usr/bin/env python3
"""Render a WAV excerpt from chart rows in song seconds. One clap per attack, louder on chords."""
import argparse
import json
import math
from pathlib import Path
import subprocess
import wave

import numpy as np

SR = 44100


def clap():
    # A short burst of midrange noise with a soft second reflection.
    t = np.arange(round(.057 * SR)) / SR
    noise = np.random.default_rng(7).standard_normal(len(t))
    band = np.convolve(noise, np.diff(np.hanning(13)), mode='same')
    env = np.exp(-t / .010) + .36 * np.exp(-np.maximum(0, t-.007) / .008) * (t >= .007)
    sound = band * env
    return sound / np.max(np.abs(sound))


def render(data, start, length, solo):
    # Trim decoded PCM by sample number. Seeking in a compressed stream can shift the claps.
    out = np.zeros((length, 2), dtype=np.float32)
    if not solo:
        path = Path(data['audio'])
        if not path.is_file():
            raise FileNotFoundError(path)
        trim = f'aresample={SR},atrim=start_sample={start}:end_sample={start+length}'
        raw = subprocess.check_output(['ffmpeg', '-v', 'error', '-nostdin', '-i', str(path.resolve()),
                                       '-vn', '-af', trim, '-ac', '2', '-f', 'f32le', '-'])
        music = np.frombuffer(raw, dtype='<f4').reshape(-1, 2)
        if not len(music):
            raise ValueError('Excerpt starts after the end of the song.')
        out[:len(music)] = music * .70
    hit = clap()
    for sec, count in data['rows']:
        if not math.isfinite(sec) or type(count) is not int or count < 1:
            raise ValueError('Expected [seconds, positive key count] per attack.')
        pos = round(sec * SR) - start
        if 0 <= pos < length:
            n = min(len(hit), length - pos)
            gain = .42 if count == 1 else .65
            out[pos:pos+n] += gain * hit[:n, None]
    # Use one gain for the entire stereo excerpt to preserve the relative accents.
    out *= .97 / max(.97, np.max(np.abs(out)))
    return np.rint(out * 32767).astype('<i2')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('rows', type=Path, help='JSON with audio path and rows of [seconds, key count]')
    p.add_argument('output', type=Path, help='New stereo WAV file')
    p.add_argument('--start', type=float, default=0, help='Start in song seconds')
    p.add_argument('--duration', type=float, default=12, help='Length in seconds')
    p.add_argument('--solo', action='store_true', help='Claps alone, without decoding the music')
    args = p.parse_args()
    if not math.isfinite(args.start) or args.start < 0 or not math.isfinite(args.duration) or args.duration < 1/SR:
        p.error('Use a nonnegative start and a duration of at least one sample.')
    try:
        data = json.loads(args.rows.read_text(encoding='utf-8'))
        audio = render(data, round(args.start * SR), round(args.duration * SR), args.solo)
        with args.output.open('xb') as new_file, wave.open(new_file, 'wb') as wav:
            wav.setparams((2, 2, SR, len(audio), 'NONE', 'not compressed'))
            wav.writeframes(audio.tobytes())
    except (OSError, KeyError, TypeError, ValueError, subprocess.CalledProcessError) as exc:
        p.error(str(exc))


if __name__ == '__main__':
    main()
