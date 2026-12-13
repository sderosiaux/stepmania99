#!/usr/bin/env python3
# /// script
# dependencies = ["numpy", "scipy"]
# ///
"""Compare decoded musical attacks and exported strikes on a verified sixteenth-note grid.

Look for recurring drum samples by example and changes in spectral content per
layer. The marks are evidence for hand transcription, not note prescriptions.
"""
import argparse
import filecmp
from itertools import groupby
import json
from pathlib import Path
import subprocess

import numpy as np
from scipy.ndimage import maximum_filter1d
from scipy.signal import butter, correlate, sosfiltfilt
from phrases import decode, SR

# A repeated sample can be detected under a different chord by restricting the
# match to the part of the spectrum that distinguishes it from its neighbours.
SOUNDS = {'kick': (48, 430, .079), 'clap': (1750, 5300, .052), 'hat': (5800, 10000, .048)}


def mono(path):
    return decode(str(path.resolve())).mean(axis=1)


def band(y, lo, hi):
    return sosfiltfilt(butter(4, (lo, hi), fs=SR, btype='bandpass', output='sos'), y)


def match(drum, grid, dt, kind, example, slots=16):
    """Normalized waveform correlation with a small search radius for phase variation."""
    lo, hi, length = SOUNDS[kind]
    y = band(drum, lo, hi)
    n = round(SR * min(length, .8 * dt))
    margin = round(SR * min(.015, dt * .22))
    samples = []
    for spec in example.split(','):
        b, k = map(int, spec.split(':'))
        if not (b >= 0 and 0 <= k < slots and slots*b+k < len(grid)):
            raise ValueError(f'Invalid {kind} reference {spec}, use bar:tick (0–{slots-1})')
        i = grid[slots*b+k]
        if i < 0 or i+n > len(y):
            raise ValueError('Reference outside audio')
        samples.append(y[i:i+n])
    template = np.mean(samples, axis=0)
    norm = np.linalg.norm(template)
    if norm < 1e-6:
        raise ValueError(f'Silent {kind} reference')
    # Keep the normalization stable in silence. Quiet echoes can be perfect matches.
    power = np.cumsum(np.r_[0., y*y])
    energy = np.sqrt(np.maximum(power[n:]-power[:-n], (.12*norm)**2))
    similarity = correlate(y, template/norm, mode='valid') / energy
    ix = grid[:, None] + np.arange(-margin, margin+1)
    valid = (ix >= 0) & (ix < len(similarity))
    return np.where(valid, similarity[np.clip(ix, 0, len(similarity)-1)], 0).max(axis=1)


def attack(y, grid, dt):
    """Positive log spectral change near each subdivision. Inspired by SuperFlux:
    compare to a frequency-local maximum of the previous spectrum to limit vibrato.
    """
    width = round(min(.046, dt*.6)*SR)
    window = np.hanning(width)
    step = round(min(.018, dt*.23)*SR)
    offsets = np.arange(-width//2, -width//2+width)
    # Test several local alignments. Keep sub-grid timing in the audio itself.
    result = np.zeros(len(grid))
    for start in range(0, len(grid), 256):
        ix = grid[start:start+256, None] + offsets
        def spec(shift):
            pos = ix + shift
            w = np.where((pos >= 0) & (pos < len(y)), y[np.clip(pos, 0, len(y)-1)], 0.)
            return np.log1p(2*abs(np.fft.rfft(w*window)))
        prev = spec(-step)
        for shift in (0, step, 2*step):
            cur = spec(shift)
            delta = np.maximum(0., cur-maximum_filter1d(prev, 3, axis=1))
            part = result[start:start+len(ix)]
            np.maximum(part, delta.mean(axis=1), out=part)
            prev = cur
    return result


def low_rise(y, grid, dt):
    """A change in the bass envelope, with a floor for residual noise between hits."""
    y = band(y, 32, 170)
    n = round(SR*min(.041, dt*.42))
    power = np.cumsum(np.r_[0., y*y])
    def energy(i):
        return power[np.clip(i+n, 0, len(y))]-power[np.clip(i, 0, len(y))]
    after, before = energy(grid), energy(grid-n)
    floor = np.percentile(after, 95)*.008 + 1e-10
    return np.maximum(0., 10*np.log10((after+floor)/(before+floor)))


def marks(arr):
    high = max(np.percentile(arr, 98), np.max(arr)*.15, 1e-7)
    return np.minimum(9, np.floor(10*arr/high)).astype(int)


def align(rows, t0, dt, size):
    out = np.zeros(size, dtype=int)
    for sec, count in rows:
        pos = (sec-t0)/dt
        i = round(pos)
        if not 0 <= i < size or abs(i-pos) > .16 or out[i]:
            raise ValueError(f'{sec:.3f}s outside the proposed grid or repeated. Check timing/subdivision.')
        if type(count) is not int or not 1 <= count <= 4:
            raise ValueError('Expected one to four keys')
        out[i] = count
    return out


def runs(mask):
    events = []
    i = 0
    for occupied, group in groupby(mask):
        size = sum(1 for _ in group)
        if occupied:
            events.append((size, i))
        i += size
    return sorted(events, reverse=True)


def verify_alignment(mix, stems):
    """Check a loud half-second in each third. Codec noise in a fade is not a timing reference."""
    total = sum(y[:len(mix)] for y in stems)
    margin = round(SR*.05)
    width = SR//2
    # Sample across the track, including short clips. Never validate a silent recording by omission.
    starts = np.linspace(margin, len(mix)-margin-width, max(3, len(mix)//width), dtype=int)
    energy = np.array([np.linalg.norm(mix[i:i+width]) for i in starts])
    if not np.isfinite(energy).all() or energy.max() < np.sqrt(width)*1e-4:
        raise ValueError('No audible mix to check stem alignment.')
    for region in np.array_split(np.arange(len(starts)), 3):
        j = region[energy[region].argmax()]
        if energy[j] < energy.max()*.01:
            continue
        i = starts[j]
        part = mix[i:i+width]
        search = total[i-margin:i+width+margin].astype(float)
        power = np.cumsum(np.r_[0., search**2])
        norm = np.sqrt(np.maximum(0., power[width:]-power[:-width]))
        corr = correlate(search, part, mode='valid') / (energy[j]*norm + 1e-12)
        pos = int(corr.argmax())-margin
        sim = corr[pos+margin]
        if abs(pos) > SR*.005 or not np.isfinite(sim) or sim < .70:
            raise ValueError(f'Stem sum differs from mix at {i/SR:.1f}s (lag {1000*pos/SR:.1f} ms, similarity {sim:.2f}). Check stems.')


def read_rows(path, audio):
    data = json.loads(path.read_text(encoding='utf-8'))
    source = Path(data['audio'])
    if not source.samefile(audio) and not filecmp.cmp(source, audio, shallow=False):
        raise ValueError('Rows exported for a different audio file. Check the recording and encoder delay.')
    return data['rows']


def inspect(args):
    dt = 15 / args.bpm
    y = mono(args.audio)
    if len(y) < SR or not .025 <= dt <= .5 or abs(args.zero) >= len(y)/SR:
        raise ValueError('Check BPM, audio length and beat zero')
    slots = args.beats_per_bar * 4
    size = slots*int(np.ceil((len(y)/SR-args.zero)/(slots*dt)))
    grid = np.rint(SR*(args.zero+dt*np.arange(size))).astype(int)
    stop = min(size//slots, args.stop if args.stop is not None else size//slots)
    if not 0 <= args.start < stop:
        raise ValueError('Invalid bar range')
    layers = {}
    if args.stems:
        for name in ('drums', 'bass', 'vocals', 'other'):
            part = mono(args.stems/(name+'.wav'))
            if abs(len(part)-len(y)) > .005*SR:
                raise ValueError('Unaligned stem length: '+name)
            layers[name] = np.pad(part[:len(y)], (0, max(0, len(y)-len(part))))
        verify_alignment(y, layers.values())
    cols = {}
    drum = layers.get('drums', y)
    for name in SOUNDS:
        example = getattr(args, name)
        if example:
            positions, _, threshold = example.partition('@')
            cutoff = float(threshold) if threshold else args.threshold
            if not 0 < cutoff <= 1:
                raise ValueError('Match threshold must lie in (0, 1]')
            sim = match(drum, grid, dt, name, positions, slots)
            cols[name] = sim >= cutoff
    cols['low rise'] = marks(low_rise(layers.get('bass', y), grid, dt))
    cols['drum' if args.stems else 'flux'] = marks(attack(drum, grid, dt))
    if args.stems:
        for name in ('other', 'vocals'):
            cols[name] = marks(attack(layers[name], grid, dt))
    if args.rows:
        cols['steps'] = align(read_rows(args.rows, args.audio), args.zero, dt, size)
    print('References x = matched sound. Each energy/flux column scaled separately 0–9. Steps x = single, X = chord.')
    print('bar   sec    '+' '.join(f'{name:{slots}s}' for name in cols)+(' hits | keys per half' if args.rows else ''))
    for b in range(args.start, stop):
        slot = slice(slots*b, slots*(b+1))
        out = [f'{b:3} {grid[slots*b]/SR:7.3f}']
        for name, values in cols.items():
            symbols = '.xXXX' if name == 'steps' else '.x' if name in SOUNDS else '.123456789'
            out.append(''.join(symbols[int(v)] for v in values[slot]))
        if args.rows:
            parts = cols['steps'][slot].reshape(2, slots//2)
            out.append(' %d→%d | %d→%d' % (*np.count_nonzero(parts, axis=1), *parts.sum(axis=1)))
        print(*out)
    if args.rows:
        sl = slice(slots*args.start, slots*stop)
        hits = cols['steps'][sl] > 0
        # Separate onset coverage from emphasis. A jump on a clap counts as one hit.
        for name in SOUNDS:
            if name in cols:
                at = np.flatnonzero(cols[name][sl])
                struck = cols['steps'][sl][at]
                print(f'{name}: {len(at)} matches, {np.count_nonzero(struck)} played, {sum(struck>1)} chords')
        patterns = [tuple(row) for row in hits.reshape(-1, 4)]
        count, label, pos = 0, None, 0
        for mask, group in groupby(patterns):
            n = sum(1 for _ in group)
            if any(mask) and n > count:
                count, label, begin = n, mask, pos
            pos += n
        if count:
            print(f"Longest repeated beat: {''.join('x' if v else '.' for v in label)} × {count} at {grid[sl][4*begin]/SR:.3f}s")
        for label, mask in [('steps', hits), *((k, cols[k][sl]) for k in SOUNDS if k in cols)]:
            for n, i in runs(mask)[:4]:
                if n < 4:
                    break
                print(f'{label} run at {grid[sl][i]/SR:.3f}s, {n} slots, {hits[i:i+n].sum()} played')


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('audio', type=Path)
    p.add_argument('--bpm', type=float, required=True)
    p.add_argument('--zero', type=float, required=True, help='Seconds of beat zero')
    p.add_argument('--beats-per-bar', type=int, choices=range(2, 13), default=4,
                   help='Quarter notes per musical group for output and sample positions. Does not change SM timing.')
    p.add_argument('--stems', type=Path, help='Folder with aligned drums, bass, vocals and other WAVs')
    p.add_argument('--rows', type=Path, help='JSON from check-chart.mjs --rows')
    p.add_argument('--threshold', type=float, default=.70, help='Minimum correlation for reference matches')
    for name in SOUNDS:
        p.add_argument('--'+name, help='One sample or aligned examples, bar:tick[,bar:tick,…][@threshold]')
    p.add_argument('--start', type=int, default=0)
    p.add_argument('--stop', type=int, help='Exclusive bar number')
    a = p.parse_args()
    if not 0 < a.threshold <= 1 or not a.bpm > 0 or not np.isfinite(a.zero):
        p.error('Check threshold, BPM and beat zero')
    try:
        inspect(a)
    except (ValueError, OSError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
        p.error(str(exc))
