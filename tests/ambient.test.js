import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AMBIENT_SOUNDS, buildAmbientVoice, createNoiseBuffer, playAmbientSound, stopAmbientSound } from '../assets/js/ambient.js';
import { Views } from '../assets/js/views.js';

// Minimal Web Audio stand-in: records contexts, sources and gain ramps.
const contexts = [];

class FakeAudioContext {
    constructor() {
        this.sampleRate = 200; // tiny buffers keep the suite fast
        this.state = 'running';
        this.sources = [];
        this.startedAt = Date.now();
        this.destination = this.node();
        contexts.push(this);
    }

    get currentTime() { return (Date.now() - this.startedAt) / 1000; }

    param() {
        const calls = [];
        const record = (name) => (...args) => { calls.push([name, ...args]); };
        return {
            calls,
            setValueAtTime: record('set'),
            linearRampToValueAtTime: record('linear'),
            exponentialRampToValueAtTime: record('exponential'),
            setTargetAtTime: record('target'),
        };
    }

    node() {
        return {
            gain: this.param(), frequency: this.param(), Q: this.param(), pan: this.param(), delayTime: this.param(),
            outputs: [],
            connect(target) { this.outputs.push(target); return target; },
            disconnect() { this.outputs = []; },
        };
    }

    source() {
        const s = this.node();
        s.start = vi.fn();
        s.stop = vi.fn();
        this.sources.push(s);
        return s;
    }

    createGain() { return this.node(); }
    createBiquadFilter() { return this.node(); }
    createStereoPanner() { return this.node(); }
    createChannelMerger() { return this.node(); }
    createDelay() { return this.node(); }
    createOscillator() { return this.source(); }
    createBufferSource() { return this.source(); }
    createBuffer(channels, length) {
        const data = Array.from({ length: channels }, () => new Float32Array(length));
        return { length, getChannelData: (c) => data[c] };
    }
    resume() { this.state = 'running'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
}

const open = () => contexts.filter((c) => c.state !== 'closed');

beforeEach(() => {
    vi.useFakeTimers();
    contexts.length = 0;
    window.AudioContext = FakeAudioContext;
});

afterEach(() => {
    stopAmbientSound();
    vi.advanceTimersByTime(2000);
    delete window.AudioContext;
    vi.useRealTimers();
});

describe('ambient sound catalogue', () => {
    it('has a sound for every option in the Focus view, and no extras', () => {
        const host = document.createElement('div');
        host.innerHTML = Views.Focus();
        const options = [...host.querySelectorAll('#ambient-sound-select option')].map((o) => o.value).filter((v) => v !== 'none');
        expect(options.sort()).toEqual(Object.keys(AMBIENT_SOUNDS).sort());
    });

    it.each(Object.keys(AMBIENT_SOUNDS))('%s builds, produces sources and keeps scheduling', (type) => {
        const ctx = new FakeAudioContext();
        const voice = buildAmbientVoice(ctx, type);
        voice.pump(30);
        expect(ctx.sources.length).toBeGreaterThan(0);
        ctx.sources.forEach((s) => expect(s.start).toHaveBeenCalledTimes(1));
        voice.dispose();
    });

    it('ticks the metronome exactly once per second', () => {
        const ctx = new FakeAudioContext();
        buildAmbientVoice(ctx, 'metronome').pump(10);
        const starts = [...new Set(ctx.sources.map((s) => s.start.mock.calls[0][0].toFixed(4)))].map(Number);
        starts.slice(1).forEach((t, i) => expect(t - starts[i]).toBeCloseTo(1, 3));
    });

    it('makes noise loops without a jump at the seam', () => {
        const ctx = new FakeAudioContext();
        ctx.sampleRate = 8000;
        const data = createNoiseBuffer(ctx, 'brown').getChannelData(0);
        let largestStep = 0;
        for (let i = 1; i < data.length; i++) largestStep = Math.max(largestStep, Math.abs(data[i] - data[i - 1]));
        expect(Math.abs(data[0] - data[data.length - 1])).toBeLessThanOrEqual(largestStep * 1.5);
    });
});

describe('ambient sound player', () => {
    it('fades out before it stops sources and closes the context', () => {
        playAmbientSound('ocean');
        vi.advanceTimersByTime(1000);
        const [ctx] = contexts;
        stopAmbientSound();

        vi.advanceTimersByTime(300);
        expect(ctx.state).toBe('running');
        ctx.sources.forEach((s) => expect(s.stop).not.toHaveBeenCalled());

        vi.advanceTimersByTime(400);
        ctx.sources.forEach((s) => expect(s.stop).toHaveBeenCalled());
        expect(ctx.state).toBe('closed');
        expect(vi.getTimerCount()).toBe(0);
    });

    it('uses one context through rapid switching and leaves nothing open', () => {
        Object.keys(AMBIENT_SOUNDS).forEach((type) => {
            playAmbientSound(type);
            vi.advanceTimersByTime(60);
        });
        expect(contexts).toHaveLength(1);

        stopAmbientSound();
        vi.advanceTimersByTime(1000);
        expect(open()).toHaveLength(0);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('keeps playing when restarted while the last sound is still fading', () => {
        playAmbientSound('rain');
        vi.advanceTimersByTime(500);
        stopAmbientSound();
        vi.advanceTimersByTime(100);
        playAmbientSound('wind');
        vi.advanceTimersByTime(3000);
        expect(contexts).toHaveLength(1);
        expect(open()).toHaveLength(1);
    });

    it('treats "none" as stop and ignores a stop when nothing plays', () => {
        expect(() => stopAmbientSound()).not.toThrow();
        playAmbientSound('train');
        playAmbientSound('none');
        vi.advanceTimersByTime(1000);
        expect(open()).toHaveLength(0);
    });

    it('does not throw when AudioContext is unavailable', () => {
        delete window.AudioContext;
        expect(() => playAmbientSound('rain')).not.toThrow();
    });
});
