import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeAudioOutputName,
  AudioOutputTracker,
  type AudioOutputDevice,
  parseEnumeratedAudioOutput,
  parseMacSpAudioJson,
  setActiveAudioOutputName,
} from '../../../src/audio/output-device';
import { OPTIONS } from '../../../src/ui/options';
import { applyAudioOutputOffset, getDeviceOffset, getDeviceOffsets, setDeviceOffset } from '../../../src/ui/storage';
import { DEFAULT_SETTINGS } from '../../../src/types';

describe('parseMacSpAudioJson & parseEnumeratedAudioOutput', () => {
  it('identifies MacBook Speakers, wired External Headphones, USB DACs and Bluetooth AirPods from CoreAudio JSON', () => {
    const macSpeakers = JSON.stringify({
      SPAudioDataType: [
        {
          _items: [
            { _name: 'MacBook Pro Microphone', coreaudio_default_audio_input_device: 'spaudio_yes' },
            {
              _name: 'MacBook Pro Speakers',
              coreaudio_default_audio_output_device: 'spaudio_yes',
              coreaudio_device_transport: 'coreaudio_device_type_builtin',
              coreaudio_output_source: 'MacBook Pro Speakers',
            },
          ],
        },
      ],
    });
    expect(parseMacSpAudioJson(macSpeakers)).toEqual({
      key: 'MacBook Pro Speakers',
      name: 'MacBook Pro Speakers',
      transport: 'builtin',
    });

    // Bluetooth AirPods with curly apostrophe and generic "Default" output_source
    const airpods = JSON.stringify({
      SPAudioDataType: [
        {
          _items: [
            {
              _name: 'Stéphane’s AirPods Pro',
              coreaudio_default_audio_output_device: 'spaudio_yes',
              coreaudio_device_transport: 'coreaudio_device_type_bluetooth',
              coreaudio_output_source: 'Default',
            },
          ],
        },
      ],
    });
    expect(parseMacSpAudioJson(airpods)).toEqual({
      key: "Stéphane's AirPods Pro",
      name: "Stéphane's AirPods Pro",
      transport: 'bluetooth',
    });

    // Wired 3.5 mm jack on Apple Silicon ("External Headphones") and Intel ("Built-in Output" + "Headphones")
    const wiredAppleSilicon = JSON.stringify({
      SPAudioDataType: [
        {
          _items: [
            {
              _name: 'External Headphones',
              coreaudio_default_audio_output_device: 'spaudio_yes',
              coreaudio_device_transport: 'coreaudio_device_type_builtin',
              coreaudio_output_source: 'External Headphones',
            },
          ],
        },
      ],
    });
    expect(parseMacSpAudioJson(wiredAppleSilicon)).toEqual({
      key: 'External Headphones',
      name: 'External Headphones',
      transport: 'wired',
    });

    const wiredIntel = JSON.stringify({
      SPAudioDataType: [
        {
          _items: [
            {
              _name: 'Built-in Output',
              coreaudio_default_audio_output_device: 'spaudio_yes',
              coreaudio_device_transport: 'coreaudio_device_type_builtin',
              coreaudio_output_source: 'Headphones',
            },
          ],
        },
      ],
    });
    expect(parseMacSpAudioJson(wiredIntel)).toEqual({
      key: 'Headphones',
      name: 'Headphones',
      transport: 'wired',
    });

    expect(parseMacSpAudioJson('not-json')).toBeNull();
  });

  it('normalizes Chromium enumerateDevices() labels to match CoreAudio keys verbatim', () => {
    const chromiumDevices = [
      { kind: 'audiooutput', deviceId: 'default', groupId: 'g-bt', label: 'Default - Stéphane’s AirPods Pro (Bluetooth)' },
      { kind: 'audiooutput', deviceId: 'abc', groupId: 'g-bt', label: 'Stéphane’s AirPods Pro (Bluetooth)' },
      { kind: 'audiooutput', deviceId: 'def', groupId: 'g-spk', label: 'MacBook Pro Speakers (Built-in)' },
    ];
    expect(parseEnumeratedAudioOutput(chromiumDevices)).toEqual({
      key: "Stéphane's AirPods Pro",
      name: "Stéphane's AirPods Pro",
      transport: 'bluetooth',
    });

    // Unpermissioned browser tab with empty labels returns null cleanly
    expect(parseEnumeratedAudioOutput([{ kind: 'audiooutput', deviceId: 'default', label: '' }])).toBeNull();
  });
});

describe('per-device offset profiles (sm99.device-offsets.v1)', () => {
  beforeEach(() => {
    localStorage.clear();
    setActiveAudioOutputName(null);
  });

  afterEach(() => {
    setActiveAudioOutputName(null);
  });

  it('seeds the first device from existing offsetMs, starts new devices at 0 ms, and switches cleanly between 3 outputs (0 ms included)', () => {
    // 1. Existing player on MacBook Speakers at -12 ms upgrades -> seeded automatically
    expect(applyAudioOutputOffset('MacBook Pro Speakers', -12)).toEqual({ offsetMs: -12, known: true, seeded: true });
    expect(getDeviceOffset('MacBook Pro Speakers')).toBe(-12);

    // 2. Connects AirPods Pro for the first time -> starts at 0 ms, flagged as uncalibrated (known: false)
    expect(applyAudioOutputOffset("Stéphane's AirPods Pro", -12)).toEqual({ offsetMs: 0, known: false, seeded: false });
    expect(getDeviceOffset("Stéphane's AirPods Pro")).toBeUndefined();
    // Speakers keep their -12 ms untouched
    expect(getDeviceOffset('MacBook Pro Speakers')).toBe(-12);

    // 3. Player calibrates AirPods Pro to +145 ms, and wired External Headphones explicitly to 0 ms
    setDeviceOffset("Stéphane's AirPods Pro", 145);
    setDeviceOffset('External Headphones', 0);

    // 4. Switching freely among all three outputs restores each exact offset (including 0 ms as known: true!)
    expect(applyAudioOutputOffset('MacBook Pro Speakers', 145)).toEqual({ offsetMs: -12, known: true, seeded: false });
    expect(applyAudioOutputOffset("Stéphane's AirPods Pro", -12)).toEqual({ offsetMs: 145, known: true, seeded: false });
    expect(applyAudioOutputOffset('External Headphones', 145)).toEqual({ offsetMs: 0, known: true, seeded: false });

    // Malformed storage falls back to {}
    localStorage.setItem('sm99.device-offsets.v1', '"corrupted"');
    expect(getDeviceOffsets()).toEqual({});
  });

  it('displays the active audio output next to Offset in OPTIONS when detected', () => {
    expect(OPTIONS.offset.value({ ...DEFAULT_SETTINGS, offsetMs: 145 })).toBe('+145 ms');
    setActiveAudioOutputName("Stéphane's AirPods Pro");
    expect(activeAudioOutputName()).toBe("Stéphane's AirPods Pro");
    expect(OPTIONS.offset.value({ ...DEFAULT_SETTINGS, offsetMs: 145 })).toBe("+145 ms · Stéphane's AirPods Pro");
  });
});

describe('AudioOutputTracker', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('detects host switches and falls back to MediaDevices when audio-output.json returns 404', async () => {
    let hostDevice: AudioOutputDevice = { key: 'MacBook Pro Speakers', name: 'MacBook Pro Speakers', transport: 'builtin' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ device: hostDevice }) }))
    );
    const changes: Array<[string, boolean]> = [];
    const tracker = new AudioOutputTracker((dev, isInitial) => changes.push([dev.key, isInitial]), () => false);

    await tracker.refresh();
    await tracker.refresh(); // same device -> no duplicate callback
    hostDevice = { key: "Stéphane's AirPods Pro", name: "Stéphane's AirPods Pro", transport: 'bluetooth' };
    await tracker.refresh();
    tracker.stop();

    expect(changes).toEqual([
      ['MacBook Pro Speakers', true],
      ["Stéphane's AirPods Pro", false],
    ]);

    // Browser fallback (404 on audio-output.json -> enumerateDevices)
    const fetch404 = vi.fn(async () => ({ ok: false, status: 404 }));
    vi.stubGlobal('fetch', fetch404);
    vi.stubGlobal('navigator', {
      ...navigator,
      mediaDevices: {
        enumerateDevices: async () => [{ kind: 'audiooutput', deviceId: 'default', label: 'Default - External Headphones (Built-in)' }],
      },
    });
    const webChanges: string[] = [];
    const webTracker = new AudioOutputTracker((dev) => webChanges.push(dev.key));
    await webTracker.refresh();
    await webTracker.refresh();
    expect(fetch404).toHaveBeenCalledTimes(1); // cached as absent after first 404
    expect(webChanges).toEqual(['External Headphones']);
  });
});
