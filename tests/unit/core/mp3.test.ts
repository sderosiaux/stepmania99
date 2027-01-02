import { describe, expect, it } from 'vitest';
import { mp3SilenceMs } from '../../../src/audio/mp3';

// The first bytes of an MP3, as encoders write them, and the silence StepMania plays where Chrome does not.

interface Head {
  /** Bytes 2 and 3 of the frame: 0xfb is MPEG 1, 0xf3 is MPEG 2 */
  version?: number;
  /** Two bits: 0 is 44.1 kHz in MPEG 1 and 22.05 in MPEG 2, 1 is 48 and 24 */
  rate?: number;
  mono?: boolean;
  facts?: 'Info' | 'Xing' | '';
  encoder?: string;
  delay?: number;
  /** A title and a cover before the sound */
  tag?: number;
}

function mp3({ version = 0xfb, rate = 0, mono = false, facts = 'Info', encoder = 'LAME3.100', delay = 576, tag = 0 }: Head = {}): ArrayBuffer {
  const b = new Uint8Array(2000 + tag);
  const write = (at: number, text: string) => [...text].forEach((c, i) => (b[at + i] = c.charCodeAt(0)));
  let at = 0;
  if (tag) {
    write(0, 'ID3');
    b.set([(tag >> 21) & 127, (tag >> 14) & 127, (tag >> 7) & 127, tag & 127], 6);
    at = 10 + tag;
  }
  b.set([0xff, version, 0x90 | (rate << 2), mono ? 0xc0 : 0x00], at);
  const mpeg1 = version === 0xfb;
  const f = at + 4 + (mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17);
  write(f, facts);
  // All four optional fields: frames, bytes, seek table, quality
  b[f + 7] = 15;
  const e = f + 8 + 4 + 4 + 100 + 4;
  write(e, encoder);
  b.set([delay >> 4, (delay & 15) << 4], e + 21);
  return b.buffer;
}

describe('silence at the start of an MP3', () => {
  it.each<[string, Head, number]>([
    ['constant bit rate: an empty frame, the encoder, the decoder', {}, 1152 + 576 + 529],
    ['variable: StepMania skips the empty frame too', { facts: 'Xing' }, 576 + 529],
    ['whatever the encoder declares', { facts: 'Xing', encoder: 'Lavc60.3', delay: 1105 }, 1105 + 529],
    ['an encoder Chrome does not trust: only the empty frame', { encoder: 'Gogo' }, 1152],
    ['behind a cover', { tag: 900 }, 1152 + 576 + 529],
    ['mono', { mono: true }, 1152 + 576 + 529],
    ['no facts', { facts: '' }, 0],
  ])('%s', (_, head, samples) => {
    expect(mp3SilenceMs(mp3(head))).toBeCloseTo((samples / 44_100) * 1000, 6);
  });

  it('other sample rates, and the shorter frames of MPEG 2', () => {
    expect(mp3SilenceMs(mp3({ rate: 1 }))).toBeCloseTo(((1152 + 1105) / 48_000) * 1000, 6);
    expect(mp3SilenceMs(mp3({ version: 0xf3 }))).toBeCloseTo(((576 + 1105) / 22_050) * 1000, 6);
  });

  it('nothing for another kind of file, an empty one, or one cut short', () => {
    for (const bytes of [[], [0x4f, 0x67, 0x67, 0x53], [0xff, 0xfb, 0x90], [0, 0, 0, 0], [...'ID3'].map((c) => c.charCodeAt(0))]) {
      expect(mp3SilenceMs(new Uint8Array(bytes).buffer)).toBe(0);
    }
  });
});
