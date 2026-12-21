import { describe, expect, it } from 'vitest';
import { shortMicName } from './retuneRecorder';
import { envelope, fileLabel, mmss, retunedFileName, retuneKey, retuneQuery, type Take } from './retuneTakes';
import { parseRoute, hrefFor } from './routes';
import { tuningById } from './tunings';

const take = (label: string): Take => ({ id: 'x', label, n: 1, sampleRate: 48000, samples: new Float32Array(10), createdAt: 0, source: 'mic' });

describe('retune takes', () => {
  it('has its own route', () => {
    expect(parseRoute('#/retune')).toEqual({ name: 'retune' });
    expect(hrefFor.retune()).toBe('#/retune');
  });

  it('names the retuned file after the take and the tuning', () => {
    expect(retunedFileName(take('take 1'), tuningById('drop-B')!.id)).toBe('take-1-drop-B.wav');
    expect(retunedFileName(take('take 12'), tuningById('drop-Csharp')!.id)).toBe('take-12-drop-Csharp.wav');
    expect(retunedFileName(take('riff idea'), tuningById('drop-A')!.id, 'psola')).toBe('riff-idea-drop-A-psola.wav');
    expect(retunedFileName(take('Ünïcode / riff?'), 'drop-A')).toBe('Unicode-riff-drop-A.wav');
  });

  it('asks for one shift, or each string its own, and keeps each apart', () => {
    expect(retuneQuery({ semitones: 2 }, 'rb')).toBe('semitones=2&method=rb');
    const strings = { offsets: [-2, 0, 0, 0, 0, 0], open: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'] };
    expect(new URLSearchParams(retuneQuery(strings, 'm'))).toEqual(new URLSearchParams({ strings: '-2,0,0,0,0,0', open: 'E2,A2,D3,G3,B3,E4', method: 'm' }));
    // The cache key holds the moves and the method, not just a semitone count.
    const keys = new Set([
      retuneKey('t', { semitones: -2 }, 'rb'),
      retuneKey('t', { semitones: -2 }, 'pv'),
      retuneKey('t', strings, 'm'),
      retuneKey('t', { ...strings, offsets: [0, -2, 0, 0, 0, 0] }, 'm'),
      retuneKey('t', { ...strings, open: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'] }, 'm'),
    ]);
    expect(keys.size).toBe(5);
  });

  it('labels a file by its name, short, cut at a word', () => {
    expect(fileLabel('riff_idea.wav')).toBe('riff idea');
    expect(fileLabel('a very long recording name from my phone 2026-11-23.m4a')).toBe('a very long recording name');
    expect(fileLabel('.wav')).toBe('file');
  });

  it('outlines a waveform by its loudest samples', () => {
    const x = Float32Array.from([0, 0.5, -0.9, 0.1, 0, 0, 0.2, -0.3]);
    expect([...envelope(x, 4)].map((v) => Math.round(v * 10) / 10)).toEqual([0.5, 0.9, 0, 0.3]);
    expect(envelope(new Float32Array(0), 4)).toEqual(new Float32Array(4));
  });

  it('says times and microphones briefly', () => {
    expect(mmss(0)).toBe('0:00');
    expect(mmss(75.9)).toBe('1:15');
    expect(shortMicName('Default - MacBook Pro Microphone (Built-in)')).toBe('MacBook Pro Microphone');
    expect(shortMicName('Scarlett 2i2 USB (1235:8210)')).toBe('Scarlett 2i2 USB');
  });
});
