#!/usr/bin/env python3
"""Inspect 4/4 audio on a proposed grid. Bands and pitches are clues from a mix, never step decisions."""
import argparse
import subprocess
import numpy as np

SR = 22050
NAMES = 'CcDdEFfGgAaB'


def decode(path):
    raw = subprocess.check_output(['ffmpeg', '-v', 'error', '-nostdin', '-i', path,
                                   '-vn', '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'])
    return np.frombuffer(raw, dtype='<f4').reshape(-1, 2)


def pulse(x):
    # 4 ms frame hop. Use log spectral flux and refine autocorrelation peaks.
    hop = 88
    frames = np.lib.stride_tricks.sliding_window_view(x, 1024)[::hop]
    last = np.zeros(513)
    flux = []
    for i in range(0, len(frames), 1024):
        s = np.log1p(3 * abs(np.fft.rfft(frames[i:i+1024]*np.hanning(1024))))
        flux.extend(np.maximum(0, np.diff(s, axis=0, prepend=last[None])).mean(axis=1))
        last = s[-1]
    d = np.array(flux)
    d[0] = 0
    d -= d.mean()
    ac = np.fft.irfft(abs(np.fft.rfft(d, 2*len(d)))**2)
    lo, hi = round(SR*60/(hop*240)), min(round(SR*60/(hop*65)), len(d)-1)
    peaks = [i for i in range(lo, hi) if ac[i-1]<ac[i]>ac[i+1] and ac[i]>0]
    def estimate(i):
        a, b, c = ac[i-1:i+2]
        return 60*SR/(hop*(i+.5*(a-c)/(a-2*b+c)))
    return sorted(peaks, key=lambda k: -ac[k])[:4], estimate


def phase(y, t):
    """Compare each eighth with nearby sharp, high-contrast attacks. Report scatter and sample sizes."""
    # This is a local residual. A misplaced downbeat can still give a convincing result.
    ms = round(SR/1000)
    ix = np.rint(SR*t[::2]).astype(int)
    ix = ix[(ix>60*ms)&(ix<len(y)-60*ms)]
    if not len(ix):
        return
    w = np.diff(y,n=2)[ix[:,None]+np.arange(-55*ms,55*ms)]
    energy = np.mean(w.reshape(len(ix),110,ms)**2,axis=2)
    floor = np.mean(energy)*.05+1e-10
    avg = np.lib.stride_tricks.sliding_window_view(energy,6,axis=1).mean(axis=-1)
    before,after = avg[:,:-6],avg[:,6:]
    ratio = (after+floor)/(before+floor)
    pos = (np.log(ratio)*np.sqrt(after)).argmax(axis=1)
    keep = (ratio[np.arange(len(ix)),pos]>6)&(after[np.arange(len(ix)),pos]>floor*4)
    print('Local sharp attacks relative to eighths (ms, positive = later in audio). Check spread and bar phase.')
    for n,ids in enumerate(np.array_split(np.arange(len(ix)),3)):
        valid=ids[keep[ids]]
        if len(valid)>=5:
            q=np.percentile((pos[valid]+6-55)*1000*ms/SR,[25,50,75])
            print(f'  third {n+1}: {len(valid)} hits, median {q[1]:+.1f}, middle half {q[0]:+.1f} to {q[2]:+.1f}')
        else:
            print(f'  third {n+1}: insufficient sharp attacks')


def inspect(x, bpm, zero, start, stop, side):
    step = 15 / bpm
    if not np.isfinite(zero) or not .01 <= step <= 3:
        raise SystemExit("Check beat zero and BPM.")
    t = np.arange(0, len(x)/SR-zero, step) + zero
    n = min(2048, round(.84*step*SR))
    if n < 64 or len(t) < 16:
        raise SystemExit('Need at least one 4/4 bar on a plausible grid.')
    t = t[:len(t)//16*16]
    y = x[:, 0]-x[:, 1] if side else x.mean(axis=1)
    phase(y, t)
    y = np.pad(y, (n,n))
    def frames(delay):
        index = np.rint((t+delay)*SR).astype(int) + n
        return y[np.clip(index[:, None]+np.arange(n),0,len(y)-1)]
    win = np.hanning(n)
    spectrum = abs(np.fft.rfft(frames(.002)*win))
    f = np.fft.rfftfreq(n, 1/SR)
    # Compare neighbouring slices in frequency bands, plus a short onset window for drums.
    def band(a, b):
        return np.linalg.norm(spectrum[:, (f>=a)&(f<b)], axis=1)
    def attack(delay):
        return np.std(np.diff(frames(delay)[:, :min(n, 480)], n=2), axis=1)
    clicks = attack(0)
    onset = np.maximum(0, np.log((clicks+1e-6)/(attack(-.026)+1e-6))) * np.sqrt(clicks)
    def marks(v):
        a,b = np.percentile(v,[10,98])
        return np.clip(np.floor(10*(v-a)/max(1e-8,b-a)),0,9).astype(int)
    bands = [marks(q) for q in (band(35,130), band(350,2400), band(5000,10000), onset)]
    # Dominant mid/high spectral peak, with no implied source separation.
    use = (f>=300)&(f<=1400)
    loud = spectrum[:,use].max(axis=1)
    pitches = np.rint(69 + 12*np.log2(f[use][spectrum[:,use].argmax(axis=1)])).astype(int)
    threshold = np.percentile(loud,15)
    pitches = ''.join(NAMES[p%12] if a>threshold else '.' for p,a in zip(pitches,loud))
    # A coarse fingerprint of the timbre and rhythm of each bar. Compare with earlier bars only.
    v = np.log1p(spectrum[:, :min(320, len(f))]).reshape(len(t)//16,-1)
    v -= v.mean(axis=0)
    v /= np.maximum(1e-8,np.linalg.norm(v,axis=1,keepdims=True))
    sim = v @ v.T
    print('bar  time(s)  bass             mids             treble           attack           pitch hints      earlier match')
    for j in range(start,min(stop if stop is not None else len(v),len(v))):
        z = slice(j*16,j*16+16)
        line = [''.join('.123456789'[k] for k in levels[z]) for levels in bands]
        near = ''
        if j:
            k = sim[j,:j].argmax()
            if sim[j,k]>.38:
                near = f'{k} ({sim[j,k]:.2f})'
        print(f'{j:3} {t[j*16]:8.3f}', *line, pitches[z], near)


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('audio')
    p.add_argument('--bpm', type=float)
    p.add_argument('--zero', type=float, default=0, help='Audio time in seconds of beat 0, opposite sign of #OFFSET')
    p.add_argument('--start', type=int, default=0, help='First bar, zero-based')
    p.add_argument('--stop', type=int, help='Exclusive end bar')
    p.add_argument('--side', action='store_true', help='Show stereo difference to reduce centered parts')
    a=p.parse_args()
    x=decode(a.audio)
    if len(x)<SR or a.start<0 or (a.bpm is not None and a.bpm<=0):
        p.error('Use audio longer than a second, a nonnegative start and a positive BPM.')
    print(f'Duration {len(x)/SR:.3f} s')
    if a.bpm is None:
        peaks, estimate=pulse(x.mean(axis=1))
        print('Approximate pulse candidates (BPM, check half/double and drift):',*[round(estimate(k),2) for k in peaks])
    else:
        inspect(x,a.bpm,a.zero,a.start,a.stop,a.side)
