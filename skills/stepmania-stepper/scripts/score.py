"""Optional miniature score for hand-authored 4/4, constant-tempo dance-single simfiles.
Bars consist of eight space-separated eighths. Each accepts a second sixteenth.
1 2 3 4 = S D K L. A B C D E F = 14 23 13 24 12 34. Dash = rest.
"""
from pathlib import Path
from math import isfinite

LANES = dict(zip('1234ABCDEF-', ('1','2','3','4','14','23','13','24','12','34','')))
MIRROR = str.maketrans('1234CDEF','4321DCFE')


class Score:
    def __init__(self):
        self.bars = []

    def bar(self, line, *holds, flip=False):
        """Each hold is (start, lane, length), counting sixteenths from 0, lanes from 1."""
        parts = line.split()
        if len(parts)!=8 or any(len(p)>2 or any(c not in LANES for c in p) for p in parts):
            raise ValueError(f'Bar {len(self.bars)} needs eight eighths, e.g. A 2 3 12 F 2 4 1. Got {line!r}')
        pattern = ''.join(p.ljust(2, '-') for p in parts)
        for start,lane,length in holds:
            if not all(isinstance(k,int) for k in (start,lane,length)) or not (
                0<=start<16 and 1<=lane<=4 and length>0 and str(lane) in LANES[pattern[start]]
            ):
                raise ValueError(f'Invalid hold {(start,lane,length)} in bar {len(self.bars)}')
        if flip:
            pattern = pattern.translate(MIRROR)
            holds = [(k,5-l,d) for k,l,d in holds]
        self.bars.append((pattern,holds))

    def rows(self):
        rows = [['0']*4 for _ in range(16*len(self.bars))]
        for j,(pattern,_) in enumerate(self.bars):
            for k,sym in enumerate(pattern):
                for lane in LANES[sym]:
                    rows[16*j+k][int(lane)-1] = '1'
        for j,(_,holds) in enumerate(self.bars):
            for k,l,d in holds:
                i = 16*j+k
                if i+d>=len(rows) or rows[i][l-1]!='1' or any(row[l-1]!='0' for row in rows[i+1:i+d+1]):
                    raise ValueError(f'Overlapping or out-of-range hold at bar {j}, tick {k}, lane {l}')
                rows[i][l-1],rows[i+d][l-1] = '2','3'
        if not any('1' in row or '2' in row for row in rows):
            raise ValueError('No notes')
        return [''.join(r) for r in rows]

    def render(self, *, title, artist, music, bpm, zero, level, difficulty='Hard',
               credit='Astra', jacket='', preview=(0,12)):
        """Return text only. zero is the time of beat zero on the decoded audio, in seconds."""
        if not title.strip() or not music.strip() or difficulty not in ('Beginner','Easy','Medium','Hard','Challenge'):
            raise ValueError('Check title, music and difficulty')
        if not all(isfinite(x) for x in (bpm,zero,*preview)) or bpm<=0 or not isinstance(level,int) or level<1 or preview[0]<0 or preview[1]<=0:
            raise ValueError('Check BPM, beat zero, preview and level')
        if ':' in credit or any(set(s)&set(';\r\n') for s in (title,artist,music,jacket,credit)):
            raise ValueError('Invalid simfile delimiter in metadata')
        keys = dict(TITLE=title, ARTIST=artist, CREDIT=credit, MUSIC=music, JACKET=jacket,
                    OFFSET=f'{-zero:.6f}', SAMPLESTART=f'{preview[0]:.6f}', SAMPLELENGTH=f'{preview[1]:.6f}',
                    SELECTABLE='YES', BPMS=f'0={bpm:.6f}')
        header = ''.join(f'#{k}:{v};\n' for k,v in keys.items() if v)
        measures=[]
        rows=self.rows()
        for i in range(0,len(rows),16):
            m=rows[i:i+16]
            stride=next(n for n in (4,2,1) if all(r=='0000' for k,r in enumerate(m) if k%n))
            measures.append('\n'.join(m[::stride]))
        return (header+f'\n#NOTES:\n     dance-single:\n     {credit}:\n     {difficulty}:\n'
                f'     {level}:\n     0,0,0,0,0:\n'+'\n,\n'.join(measures)+'\n;\n')

    def write(self, path, **metadata):
        """Create a new file. Use render() in a scratch directory while iterating."""
        text=self.render(**metadata)
        with Path(path).open('x',encoding='utf-8') as f:
            f.write(text)
