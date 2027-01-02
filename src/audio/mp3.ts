// ============================================================================
// The silence at the start of an MP3.
//
// An encoder puts some before the music, and often a first frame with no sound
// in it, only facts about the file. StepMania plays both (on purpose: "so we
// match DWI sync", RageSoundReader_MP3.cpp), so charts are timed with them.
// Chrome reads the facts and starts at the music. The same file is then up to
// 51 ms ahead of its chart.
// ============================================================================

const SAMPLE_RATES = [
  [11025, 12000, 8000],
  [],
  [22050, 24000, 16000],
  [44100, 48000, 32000],
];
/** Every decoder is this late, on top of the silence the encoder declares */
const DECODER_DELAY = 529;
/** Encoders whose declared silence Chrome takes out (ffmpeg, libavformat/mp3dec.c) */
const TRIMMED = ['LAME', 'Lavf', 'Lavc'];

/** The silence StepMania plays at the start of this file and Chrome leaves out, ms. 0 for anything but such an MP3 */
export function mp3SilenceMs(file: ArrayBuffer): number {
  const b = new Uint8Array(file);
  const text = (at: number, length = 4) => String.fromCharCode(...b.subarray(at, at + length));
  let at = 0;
  // Tags with the title and the cover may come first. Their size is written in 7-bit bytes
  while (text(at, 3) === 'ID3' && at + 10 < b.length) at += 10 + ((b[at + 6]! << 21) | (b[at + 7]! << 14) | (b[at + 8]! << 7) | b[at + 9]!);
  while (b[at] === 0) at++;
  const version = (b[at + 1]! >> 3) & 3;
  const rate = SAMPLE_RATES[version]?.[(b[at + 2]! >> 2) & 3];
  const isLayer3 = b[at] === 0xff && (b[at + 1]! & 0xe6) === 0xe2;
  if (!isLayer3 || !rate) return 0;

  const mpeg1 = version === 3;
  const mono = b[at + 3]! >> 6 === 3;
  const facts = at + 4 + (mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17);
  const kind = text(facts);
  if (kind !== 'Info' && kind !== 'Xing') return 0;
  // StepMania skips this frame when the bit rate varies ("Xing"), and plays it as silence when it does not ("Info")
  let samples = kind === 'Info' ? (mpeg1 ? 1152 : 576) : 0;
  const fields = b[facts + 7]!;
  const encoder = facts + 8 + (fields & 1 ? 4 : 0) + (fields & 2 ? 4 : 0) + (fields & 4 ? 100 : 0) + (fields & 8 ? 4 : 0);
  if (TRIMMED.includes(text(encoder))) samples += ((b[encoder + 21]! << 4) | (b[encoder + 22]! >> 4)) + DECODER_DELAY;
  return (samples / rate) * 1000;
}
