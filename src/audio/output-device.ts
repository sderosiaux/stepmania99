// ============================================================================
// Audio output device detection (Electron + WebAudio/MediaDevices).
//
// Why: switching between MacBook speakers, wired 3.5 mm / USB headphones and
// Bluetooth AirPods changes hardware output latency by up to ~160 ms. Tracking
// the active default audio output lets the game remember one global `offsetMs`
// per output device and restore it automatically on hot-swap or next launch.
// ============================================================================

export type AudioTransport = 'builtin' | 'wired' | 'usb' | 'bluetooth' | 'hdmi' | 'virtual' | 'unknown';

export interface AudioOutputDevice {
  /** Normalized identifier used as the persistence key in localStorage */
  key: string;
  /** Human-readable device label shown in Options, Calibration and toasts */
  name: string;
  transport: AudioTransport;
}

export interface MediaDeviceInfoLike {
  kind: string;
  deviceId: string;
  groupId?: string;
  label: string;
}

const DEFAULT_PREFIX_RE = /^(?:default|par d[ée]faut|system default|standard|communications)\s*[-–:]\s*/i;
const TRAILING_TAG_RE = /\s*\((?:built-in|bluetooth|virtual|usb|hdmi|displayport|[0-9a-f]{4}:[0-9a-f]{4})\)\s*$/i;
const GENERIC_BUILTIN_RE = /^(?:built-in(?: audio| output)?|sortie int[ée]gr[ée]e)$/i;

let currentOutputName: string | null = null;

/** Active audio output label for UI display (Options / Calibration), or null when unknown */
export function activeAudioOutputName(): string | null {
  return currentOutputName;
}

export function setActiveAudioOutputName(name: string | null): void {
  currentOutputName = name;
}

export function classifyAudioTransport(rawLabel: string, rawTransport = ''): AudioTransport {
  const t = rawTransport.toLowerCase();
  if (t.includes('bluetooth')) return 'bluetooth';
  if (t.includes('usb')) return 'usb';
  if (t.includes('hdmi') || t.includes('displayport')) return 'hdmi';
  if (t.includes('virtual')) return 'virtual';

  const l = rawLabel.toLowerCase();
  if (/\b(?:airpods|bluetooth|bt|wireless|buds|beats|bose)\b|wh-1000|wf-1000|\((?:bluetooth)\)/i.test(l)) return 'bluetooth';
  if (/\b(?:usb|dac|scarlett|focusrite|fiio|schiit|steinberg|motu|audiobox)\b|\([0-9a-f]{4}:[0-9a-f]{4}\)/i.test(l)) return 'usb';
  if (/\b(?:hdmi|displayport)\b/i.test(l)) return 'hdmi';
  if (/\b(?:blackhole|soundflower|loopback|virtual)\b/i.test(l)) return 'virtual';
  if (/\b(?:headphones?|casque|earphones?|line out)\b/i.test(l)) return 'wired';
  if (t.includes('builtin') || /\b(?:speakers?|haut-parleurs?|macbook|imac|mac mini|mac studio|mac pro|built-in)\b/i.test(l)) return 'builtin';
  return 'unknown';
}

/** Clean a raw OS or Chromium label so CoreAudio and MediaDevices produce the exact same key & display name */
export function cleanAudioOutputName(raw: string): string {
  return raw
    .replace(/[\u2018\u2019]/g, "'")
    .replace(DEFAULT_PREFIX_RE, '')
    .replace(TRAILING_TAG_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeDeviceKey(name: string): string {
  return cleanAudioOutputName(name);
}

/** Parse macOS `system_profiler SPAudioDataType -json` output to find the active default output device */
export function parseMacSpAudioJson(jsonText: string): AudioOutputDevice | null {
  try {
    const parsed = JSON.parse(jsonText) as { SPAudioDataType?: Array<{ _items?: Array<Record<string, unknown>> }> };
    const groups = parsed.SPAudioDataType;
    if (!Array.isArray(groups)) return null;
    for (const group of groups) {
      if (!Array.isArray(group._items)) continue;
      for (const item of group._items) {
        if (item.coreaudio_default_audio_output_device !== 'spaudio_yes') continue;
        const rawName = typeof item._name === 'string' ? item._name.trim() : '';
        const outSource = typeof item.coreaudio_output_source === 'string' ? item.coreaudio_output_source.trim() : '';
        const rawTransport = typeof item.coreaudio_device_transport === 'string' ? item.coreaudio_device_transport : '';
        const useSource = GENERIC_BUILTIN_RE.test(rawName) && outSource.length > 0 && !/^default$/i.test(outSource);
        const chosen = useSource ? outSource : rawName || outSource;
        const name = cleanAudioOutputName(chosen);
        if (!name) continue;
        return {
          key: normalizeDeviceKey(name),
          name,
          transport: classifyAudioTransport(chosen, rawTransport),
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Resolve the active default output device from `navigator.mediaDevices.enumerateDevices()` */
export function parseEnumeratedAudioOutput(devices: readonly MediaDeviceInfoLike[]): AudioOutputDevice | null {
  const outputs = devices.filter((d) => d.kind === 'audiooutput' && typeof d.label === 'string' && d.label.trim().length > 0);
  if (outputs.length === 0) return null;

  const def = outputs.find((d) => d.deviceId === 'default');
  let rawLabel = '';
  if (def) {
    // Prefer the matching physical device entry (avoids localized "Default - " prefixes)
    const physical =
      def.groupId && def.groupId.length > 0
        ? outputs.find((d) => d.deviceId !== 'default' && d.deviceId !== 'communications' && d.groupId === def.groupId)
        : undefined;
    rawLabel = physical ? physical.label : def.label;
  } else {
    rawLabel = outputs[0]!.label;
  }

  const name = cleanAudioOutputName(rawLabel);
  if (!name || /^default$/i.test(name)) return null;
  return {
    key: normalizeDeviceKey(name),
    name,
    transport: classifyAudioTransport(rawLabel),
  };
}

const BASE = typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : '/';
const HOST_POLL_MS = 4000;

export class AudioOutputTracker {
  private current: AudioOutputDevice | null = null;
  private hostState: 'unknown' | 'available' | 'absent' = 'unknown';
  private inflight: Promise<AudioOutputDevice | null> | null = null;
  private pollTimer = 0;
  private started = false;

  constructor(
    private readonly onChange: (device: AudioOutputDevice, isInitial: boolean) => void,
    private readonly canPoll: () => boolean = () => true
  ) {}

  get device(): AudioOutputDevice | null {
    return this.current;
  }

  start(): void {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    navigator.mediaDevices?.addEventListener?.('devicechange', this.onDeviceEvent);
    window.addEventListener('focus', this.onDeviceEvent);
    void this.refresh();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = 0;
    }
    navigator.mediaDevices?.removeEventListener?.('devicechange', this.onDeviceEvent);
    window.removeEventListener('focus', this.onDeviceEvent);
  }

  private onDeviceEvent = (): void => {
    void this.refresh();
  };

  private ensureHostPoll(): void {
    if (this.pollTimer || !this.started || this.hostState !== 'available' || typeof window === 'undefined') return;
    // Catches macOS Control Center / AirPods ear-detection switches that happen without a window blur or USB plug event
    this.pollTimer = window.setInterval(() => {
      if (this.canPoll()) void this.refresh();
    }, HOST_POLL_MS);
  }

  /** Detect the current default output device and fire `onChange` whenever `device.key` changes */
  refresh(): Promise<AudioOutputDevice | null> {
    if (this.inflight) return this.inflight;
    this.inflight = this.detect().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async detect(): Promise<AudioOutputDevice | null> {
    let detected: AudioOutputDevice | null = null;

    if (this.hostState !== 'absent' && typeof fetch === 'function') {
      try {
        const res = await fetch(`${BASE}audio-output.json`, { cache: 'no-store' });
        if (res && res.ok) {
          this.hostState = 'available';
          this.ensureHostPoll();
          const payload = (await res.json()) as { device?: AudioOutputDevice | null };
          if (payload?.device && typeof payload.device.key === 'string' && typeof payload.device.name === 'string') {
            detected = payload.device;
          }
        } else {
          this.hostState = 'absent';
        }
      } catch {
        this.hostState = 'absent';
      }
    }

    if (!detected && typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.enumerateDevices === 'function') {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        if (Array.isArray(list)) detected = parseEnumeratedAudioOutput(list);
      } catch {
        /* permission or unsupported browser */
      }
    }

    if (detected && detected.key !== this.current?.key) {
      const isInitial = this.current === null;
      this.current = detected;
      this.onChange(detected, isInitial);
    }
    return this.current;
  }
}
