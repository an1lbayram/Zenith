// ====================================================
// PROCEDURAL AMBIENT SOUND ENGINE (20 SOUND PROFILES)
// Everything is synthesized with the Web Audio API, no audio files.
//
// - One shared AudioContext. Each playing sound is a "voice" with its own
//   output bus, so switching crossfades instead of cutting (no click).
// - Every node of a voice, including one-off events (thunder, pops, chirps),
//   goes through that bus and therefore fades out with it.
// - One-off events are scheduled ahead on the audio clock, not fired from
//   setInterval, so rhythms stay steady when the tab's timers are throttled.
// ====================================================

const FADE_OUT = 0.35; // seconds
const SCHEDULE_AHEAD = 0.02; // keeps automation starts in the future
const HORIZON = 3; // seconds of events scheduled in advance
const PUMP_MS = 500;
const LOOP_SECONDS = 10;
const LOOP_CROSSFADE = 0.5;

const rand = (min, max) => min + Math.random() * (max - min);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

// ----------------------------------------------------
// Buffers
// ----------------------------------------------------

const scaleToRms = (data, target) => {
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const k = target / (Math.sqrt(sum / data.length) || 1);
    for (let i = 0; i < data.length; i++) data[i] *= k;
};

const fillNoise = (out, type) => {
    if (type === 'white') {
        for (let i = 0; i < out.length; i++) out[i] = Math.random() * 2 - 1;
    } else if (type === 'brown') {
        let last = 0;
        for (let i = 0; i < out.length; i++) {
            last = (last + 0.05 * (Math.random() * 2 - 1)) / 1.02;
            out[i] = last;
        }
    } else {
        // Pink (Paul Kellet's filter)
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < out.length; i++) {
            const white = Math.random() * 2 - 1;
            b0 = 0.99886 * b0 + white * 0.0555179;
            b1 = 0.99332 * b1 + white * 0.0750759;
            b2 = 0.96900 * b2 + white * 0.1538520;
            b3 = 0.86650 * b3 + white * 0.3104856;
            b4 = 0.55000 * b4 + white * 0.5329522;
            b5 = -0.7616 * b5 - white * 0.0168980;
            out[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
            b6 = white * 0.115926;
        }
    }
};

// Seamlessly looping noise at 0.1 RMS. The tail is crossfaded into the head;
// without that, every loop of brown noise jumps and ticks.
export const createNoiseBuffer = (ctx, type = 'pink') => {
    const length = Math.floor(LOOP_SECONDS * ctx.sampleRate);
    const overlap = Math.floor(LOOP_CROSSFADE * ctx.sampleRate);
    const raw = new Float32Array(length + overlap);
    fillNoise(raw, type);

    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    data.set(raw.subarray(0, length));
    for (let i = 0; i < overlap; i++) {
        const x = (i / overlap) * (Math.PI / 2);
        data[i] = raw[i] * Math.sin(x) + raw[length + i] * Math.cos(x);
    }
    scaleToRms(data, 0.1);
    return buffer;
};

// Stereo loop filled with many tiny decaying grains (raindrops, embers).
// Grains wrap around the end, so the loop has no seam. Hundreds of grains per
// second would be far too many live audio nodes, hence the pre-rendering.
const createGrainBuffer = (ctx, { perSecond, freq, decay, tone, clustered = false }) => {
    const rate = ctx.sampleRate;
    const length = Math.floor(LOOP_SECONDS * rate);
    const buffer = ctx.createBuffer(2, length, rate);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    const total = Math.round(perSecond * LOOP_SECONDS);
    let cluster = 0;

    for (let n = 0; n < total; n++) {
        if (!clustered || n === 0 || Math.random() < 0.22) cluster = Math.random() * length;
        const start = Math.floor(clustered ? cluster + rand(0, 0.16) * rate : cluster);
        const f = freq[0] * Math.pow(freq[1] / freq[0], Math.random());
        const tau = rand(decay[0], decay[1]) * rate;
        const attack = 0.0004 * rate;
        const amp = Math.pow(Math.random(), 3) * 0.9 + 0.1; // mostly faint, a few loud
        const pan = Math.random();
        const gainL = amp * Math.cos(pan * Math.PI / 2);
        const gainR = amp * Math.sin(pan * Math.PI / 2);
        const step = 2 * Math.PI * f / rate;
        const samples = Math.floor(tau * 6);
        let smooth = 0;

        for (let i = 0; i < samples; i++) {
            smooth += 0.6 * ((Math.random() * 2 - 1) - smooth);
            const env = Math.min(1, i / attack) * Math.exp(-i / tau);
            const s = env * (tone * Math.sin(step * i) + (1 - tone) * smooth * Math.sin(step * i + 1) * 2);
            const at = (start + i) % length;
            left[at] += s * gainL;
            right[at] += s * gainR;
        }
    }

    let sum = 0;
    for (let i = 0; i < length; i++) sum += (left[i] * left[i] + right[i] * right[i]) / 2;
    const k = 0.1 / (Math.sqrt(sum / length) || 1);
    // tanh rounds off the rare spots where many loud grains coincide.
    for (let i = 0; i < length; i++) { left[i] = Math.tanh(left[i] * k); right[i] = Math.tanh(right[i] * k); }
    return buffer;
};

// ----------------------------------------------------
// Voice: one playing sound and its building blocks
// ----------------------------------------------------

const createVoice = (ctx, destination, { fadeIn = 0.4, level = 1 } = {}) => {
    const t0 = ctx.currentTime + SCHEDULE_AHEAD;
    // Two gains in series: a quick switch may fade out while still fading in,
    // and this way neither ramp has to read or cancel the other.
    const bus = ctx.createGain();
    const out = ctx.createGain();
    bus.gain.setValueAtTime(0, ctx.currentTime);
    out.gain.setValueAtTime(1, ctx.currentTime);
    bus.connect(out);
    out.connect(destination);

    const sources = new Set();
    const loops = [];
    const noiseCache = {};
    let released = false;

    const track = (source, start, stop, offset) => {
        sources.add(source);
        source.onended = () => {
            sources.delete(source);
            try { source.disconnect(); } catch (e) {}
        };
        if (offset === undefined) source.start(start);
        else source.start(start, offset);
        if (stop !== undefined) source.stop(stop);
    };

    const v = {
        ctx, t0, bus,

        gain: (value = 1, to = bus) => {
            const g = ctx.createGain();
            g.gain.setValueAtTime(value, ctx.currentTime);
            g.connect(to);
            return g;
        },

        filter: (type, frequency, Q, to) => {
            const f = ctx.createBiquadFilter();
            f.type = type;
            f.frequency.setValueAtTime(frequency, ctx.currentTime);
            if (Q !== undefined) f.Q.setValueAtTime(Q, ctx.currentTime);
            f.connect(to);
            return f;
        },

        pan: (position, to = bus) => {
            if (!ctx.createStereoPanner) return to;
            const p = ctx.createStereoPanner();
            p.pan.setValueAtTime(position, ctx.currentTime);
            p.connect(to);
            return p;
        },

        noiseBuffer: (type) => (noiseCache[type] ||= createNoiseBuffer(ctx, type)),

        // Endless noise. Wide = two decorrelated copies, left and right.
        noise: (type, to, { wide = true } = {}) => {
            const buffer = v.noiseBuffer(type);
            const play = (target, offset) => {
                const source = ctx.createBufferSource();
                source.buffer = buffer;
                source.loop = true;
                source.connect(target);
                track(source, t0, undefined, offset);
            };
            if (!wide) return play(to, 0);
            const merger = ctx.createChannelMerger(2);
            merger.connect(to);
            [0, 1].forEach((channel) => {
                const g = ctx.createGain();
                g.connect(merger, 0, channel);
                play(g, channel * LOOP_SECONDS * 0.43);
            });
        },

        grains: (options, to) => {
            const source = ctx.createBufferSource();
            source.buffer = createGrainBuffer(ctx, options);
            source.loop = true;
            source.connect(to);
            track(source, t0);
        },

        osc: (type, frequency, to, start = t0, stop) => {
            const o = ctx.createOscillator();
            o.type = type;
            o.frequency.setValueAtTime(frequency, Math.min(start, ctx.currentTime));
            o.connect(to);
            track(o, start, stop);
            return o;
        },

        lfo: (frequency, depth, param) => v.osc('sine', frequency, v.gain(depth, param)),

        // Short enveloped noise burst.
        burst: (type, t, { attack = 0.001, decay, peak, to }) => {
            const g = v.gain(0, to);
            g.gain.setValueAtTime(0, t);
            g.gain.linearRampToValueAtTime(peak, t + attack);
            g.gain.setTargetAtTime(0, t + attack, decay / 5);
            const source = ctx.createBufferSource();
            source.buffer = v.noiseBuffer(type);
            source.loop = true;
            source.connect(g);
            track(source, t, t + attack + decay * 1.6, rand(0, LOOP_SECONDS - 1));
        },

        // Short enveloped tone, optionally gliding to another pitch.
        tone: (frequency, t, { type = 'sine', attack = 0.002, decay, peak, to = bus, glide, glideTime }) => {
            const g = v.gain(0, to);
            g.gain.setValueAtTime(0, t);
            g.gain.linearRampToValueAtTime(peak, t + attack);
            g.gain.setTargetAtTime(0, t + attack, decay / 5);
            const o = v.osc(type, frequency, g, t, t + attack + decay * 1.6);
            if (glide) {
                o.frequency.setValueAtTime(frequency, t);
                o.frequency.exponentialRampToValueAtTime(glide, t + (glideTime || attack + decay));
            }
            return o;
        },

        // Quiet room/valley echo; returns its input.
        echo: (time, feedback, wet, to = bus) => {
            const input = v.gain(1, to);
            const delay = ctx.createDelay(1);
            delay.delayTime.setValueAtTime(time, ctx.currentTime);
            const back = v.gain(feedback, delay);
            const damp = v.filter('lowpass', 2600, 0.5, back);
            damp.connect(v.gain(wet, to));
            delay.connect(damp);
            input.connect(delay);
            return input;
        },

        // fn(t) schedules whatever happens at t and returns seconds to the next call.
        repeat: (fn, delay = 0) => loops.push({ next: t0 + delay, fn }),

        pump: (until = ctx.currentTime + HORIZON) => {
            if (released) return;
            loops.forEach((loop) => {
                // After a long timer pause, skip what was missed.
                loop.next = Math.max(loop.next, ctx.currentTime + SCHEDULE_AHEAD / 2);
                while (loop.next < until) loop.next += loop.fn(loop.next);
            });
        },

        // Called once built: rendering buffers takes time, and a fade-in that
        // began in the past would jump straight to an audible level.
        begin: () => {
            const start = ctx.currentTime + SCHEDULE_AHEAD;
            bus.gain.setValueAtTime(0, start);
            bus.gain.linearRampToValueAtTime(level, start + fadeIn);
        },

        release: () => {
            if (released) return;
            released = true;
            const start = ctx.currentTime + SCHEDULE_AHEAD;
            out.gain.setValueAtTime(1, start);
            out.gain.linearRampToValueAtTime(0, start + FADE_OUT);
        },

        dispose: () => {
            sources.forEach((source) => {
                source.onended = null;
                try { source.stop(); } catch (e) {}
                try { source.disconnect(); } catch (e) {}
            });
            sources.clear();
            try { bus.disconnect(); } catch (e) {}
            try { out.disconnect(); } catch (e) {}
        },
    };
    return v;
};

// ----------------------------------------------------
// Shared building blocks
// ----------------------------------------------------

const pureTone = (frequency) => (v) => { v.osc('sine', frequency, v.bus); };

const binaural = (left, right) => (v) => {
    const merger = v.ctx.createChannelMerger(2);
    merger.connect(v.bus);
    [left, right].forEach((frequency, channel) => {
        const g = v.ctx.createGain();
        g.connect(merger, 0, channel);
        v.osc('sine', frequency, g);
    });
};

// Irregular gusts: moves each [param, calm, strong] together to a new strength.
const gusts = (v, targets, { calm = [2, 5], rise = [0.6, 1.6] } = {}) => {
    let strong = false;
    v.repeat((t) => {
        strong = !strong;
        const force = strong ? rand(0.6, 1) : rand(0, 0.25);
        const glide = rand(rise[0], rise[1]) * (strong ? 1 : 1.5);
        targets.forEach(([param, low, high]) => param.setTargetAtTime(low + (high - low) * force, t, glide / 2));
        return glide + rand(calm[0], calm[1]) * (strong ? 0.6 : 1);
    });
};

// ----------------------------------------------------
// The 20 sounds. `level` balances their loudness against each other.
// ----------------------------------------------------

export const AMBIENT_SOUNDS = {
    // 1. Hafif Yağmur: thin hiss, separate small drops, a few closer ones
    rain: { level: 0.32, build: (v) => {
        v.noise('pink', v.filter('highpass', 900, 0.5, v.filter('lowpass', 7000, 0.5, v.gain(0.45))));
        v.grains({ perSecond: 70, freq: [1800, 6500], decay: [0.002, 0.007], tone: 0.45 }, v.gain(0.55));
        v.repeat((t) => {
            const f = rand(900, 1900);
            v.tone(f, t, { decay: 0.06, peak: rand(0.03, 0.09), glide: f * 1.35, glideTime: 0.04, to: v.pan(rand(-0.8, 0.8)) });
            return rand(0.12, 0.6);
        }, 0.3);
    } },

    // 2. Şiddetli Fırtına: dense downpour, wind and rolling thunder
    storm: { level: 0.34, build: (v) => {
        v.noise('pink', v.filter('lowpass', 5200, 0.5, v.gain(0.55)));
        v.grains({ perSecond: 200, freq: [1200, 5000], decay: [0.002, 0.008], tone: 0.3 }, v.gain(0.35));

        const windGain = v.gain(0.3);
        const wind = v.filter('bandpass', 380, 3, windGain);
        v.noise('pink', wind);
        gusts(v, [[windGain.gain, 0.3, 1.6], [wind.frequency, 300, 700]]);

        v.repeat((t) => {
            const near = Math.random();
            const g = v.gain(0, v.pan(rand(-0.5, 0.5)));
            const lp = v.filter('lowpass', 1200, 0.6, g);
            lp.frequency.setValueAtTime(700 + near * 1500, t);
            lp.frequency.setTargetAtTime(240, t + 0.15, 1.4);
            g.gain.setValueAtTime(0, t);
            // The rumble rolls: several swells, each weaker than the last.
            let at = t + 0.04;
            let peak = rand(5, 7);
            g.gain.linearRampToValueAtTime(peak, at);
            for (let i = 0; i < 6; i++) {
                at += rand(0.25, 0.55);
                g.gain.linearRampToValueAtTime(peak * rand(0.35, 0.55), at);
                at += rand(0.12, 0.35);
                peak *= rand(0.72, 0.88);
                g.gain.linearRampToValueAtTime(peak, at);
            }
            g.gain.linearRampToValueAtTime(0, at + 2.5);
            v.burst('brown', t, { attack: 0.03, decay: 30, peak: 1, to: lp });
            if (near > 0.5) {
                v.burst('white', t, { decay: 0.35, peak: near * 0.9, to: v.filter('bandpass', 1500, 0.6, v.bus) });
            }
            return rand(9, 18);
        }, 2);
    } },

    // 3. Okyanus Dalgaları: open sea, a deep roar with long overlapping swells
    ocean: { level: 0.72, build: (v) => {
        v.noise('brown', v.filter('lowpass', 500, 0.5, v.gain(0.2)));
        [[0, -0.4], [5.5, 0.4]].forEach(([delay, side]) => {
            const g = v.gain(0.06, v.pan(side));
            const lp = v.filter('lowpass', 350, 0.4, g);
            v.noise('pink', lp);
            v.repeat((t) => {
                const rise = rand(3.5, 4.5);
                const fall = rand(5.5, 7);
                const size = rand(0.8, 1.3);
                g.gain.setTargetAtTime(size, t, rise / 2.5);
                lp.frequency.setTargetAtTime(850 * size, t, rise / 2.5);
                g.gain.setTargetAtTime(0.06, t + rise, fall / 3.5);
                lp.frequency.setTargetAtTime(350, t + rise, fall / 3);
                return rise + fall;
            }, delay);
        });
    } },

    // 4. Rüzgar Esintisi: gusts that rise in pitch and howl a little
    wind: { level: 0.6, build: (v) => {
        const body = v.gain(0.4);
        const bodyBand = v.filter('bandpass', 320, 0.9, body);
        v.noise('pink', bodyBand);
        const howl = v.gain(0.1);
        const howlBand = v.filter('bandpass', 480, 14, howl);
        v.noise('pink', howlBand);
        const howl2 = v.gain(0.05, v.pan(0.5));
        const howlBand2 = v.filter('bandpass', 760, 18, howl2);
        v.noise('pink', howlBand2);
        gusts(v, [
            [body.gain, 0.3, 1.7], [bodyBand.frequency, 260, 620],
            [howl.gain, 0.1, 2.2], [howlBand.frequency, 420, 780],
        ], { calm: [1.5, 4] });
        gusts(v, [[howl2.gain, 0, 1.6], [howlBand2.frequency, 640, 1150]], { calm: [2, 6] });
    } },

    // 5. Kamp Ateşi: soft flame rumble, clustered crackle, now and then a pop
    campfire: { level: 0.47, build: (v) => {
        const flame = v.gain(0.75);
        v.noise('brown', v.filter('lowpass', 420, 0.5, flame));
        v.lfo(3.1, 0.12, flame.gain);
        v.lfo(0.37, 0.18, flame.gain);
        v.noise('pink', v.filter('bandpass', 1400, 0.5, v.gain(0.14)));
        v.grains({ perSecond: 22, freq: [900, 5200], decay: [0.0008, 0.005], tone: 0.2, clustered: true }, v.gain(0.4));
        v.repeat((t) => {
            const side = v.pan(rand(-0.5, 0.5));
            v.burst('white', t, { attack: 0.0006, decay: rand(0.03, 0.07), peak: rand(0.6, 1.2), to: v.filter('bandpass', rand(900, 2200), 1.2, side) });
            v.tone(rand(170, 260), t, { decay: 0.05, peak: rand(0.05, 0.12), to: side });
            return rand(0.7, 3.5);
        }, 0.6);
    } },

    // 6. Beyaz Gürültü
    whitenoise: { level: 0.23, build: (v) => { v.noise('white', v.filter('lowpass', 8000, 0.7, v.bus)); } },

    // 7. Kahverengi Gürültü
    brownnoise: { level: 0.41, build: (v) => { v.noise('brown', v.bus); } },

    // 8-9. Pure tones
    focus432: { level: 0.06, build: pureTone(432) },
    solfeggio528: { level: 0.06, build: pureTone(528) },

    // 10-12. Binaural beats: the difference between the ears is the beat
    binaural_alpha: { level: 0.07, build: binaural(200, 210) },
    binaural_theta: { level: 0.07, build: binaural(150, 156) },
    binaural_beta: { level: 0.07, build: binaural(250, 265) },

    // 13. Kıyı Kumsalı Dalgaları: single waves break, then hiss back over sand
    shore: { level: 0.45, build: (v) => {
        v.noise('pink', v.filter('lowpass', 500, 0.5, v.gain(0.12)));
        const wash = v.gain(0);
        const washFilter = v.filter('lowpass', 500, 0.4, wash);
        v.noise('pink', washFilter);
        const foam = v.gain(0);
        v.noise('white', v.filter('highpass', 2600, 0.5, v.filter('lowpass', 9000, 0.5, foam)));
        v.repeat((t) => {
            const size = rand(0.75, 1.15);
            const rush = rand(1.3, 1.9);
            // Runs up...
            wash.gain.setTargetAtTime(0.7 * size, t, rush / 2);
            washFilter.frequency.setTargetAtTime(900, t, rush / 2);
            // ...breaks...
            wash.gain.setTargetAtTime(2.1 * size, t + rush, 0.12);
            washFilter.frequency.setTargetAtTime(4200, t + rush, 0.1);
            foam.gain.setTargetAtTime(0.5 * size, t + rush + 0.1, 0.25);
            // ...and drains back.
            wash.gain.setTargetAtTime(0, t + rush + 0.6, 0.8);
            washFilter.frequency.setTargetAtTime(500, t + rush + 0.6, 0.9);
            foam.gain.setTargetAtTime(0, t + rush + 1, 1.1);
            return rush + rand(4.4, 6);
        }, 0.2);
    } },

    // 14. Kozmik Uzay Uğultusu: beating low drone under a slowly drifting shimmer
    space: { level: 0.95, build: (v) => {
        const lp = v.filter('lowpass', 420, 2, v.gain(0.05));
        v.lfo(0.05, 220, lp.frequency);
        [55, 55.4, 82.4, 110.3, 164.8, 165.5].forEach((f) => v.osc('sawtooth', f, lp));
        [[329.6, 0.07, 0.012], [330.4, 0.05, 0.012], [493.9, 0.031, 0.007]].forEach(([f, speed, volume]) => {
            const g = v.gain(volume);
            v.osc('sine', f, g);
            v.lfo(speed, volume * 0.9, g.gain);
        });
        const air = v.filter('bandpass', 700, 5, v.gain(0.35));
        v.lfo(0.04, 380, air.frequency);
        v.noise('pink', air);
    } },

    // 15. Rüzgarlı Çayır & Buğday Tarlası: dry rustling stalks, faint crickets
    meadow: { level: 0.69, build: (v) => {
        const breeze = v.gain(0.2);
        v.noise('pink', v.filter('lowpass', 420, 0.5, breeze));
        const rustle = v.gain(0.15);
        const flutter = v.gain(1, rustle);
        v.noise('white', v.filter('bandpass', 4300, 0.6, flutter));
        v.lfo(6.3, 0.22, flutter.gain);
        v.lfo(9.7, 0.18, flutter.gain);
        const stalks = v.gain(0.1);
        v.grains({ perSecond: 45, freq: [2500, 7000], decay: [0.002, 0.012], tone: 0.05, clustered: true }, stalks);
        gusts(v, [[breeze.gain, 0.15, 0.6], [rustle.gain, 0.08, 0.75], [stalks.gain, 0.03, 0.25]], { calm: [1.5, 3.5] });

        [[4300, -0.7, 0.9], [4750, 0.75, 1.3]].forEach(([f, side, gap]) => {
            const p = v.pan(side);
            v.repeat((t) => {
                for (let i = 0; i < 3; i++) {
                    v.tone(f, t + i * 0.045, { attack: 0.008, decay: 0.03, peak: 0.022, to: p });
                }
                return Math.random() < 0.15 ? rand(2, 5) : gap * rand(0.9, 1.1);
            }, gap);
        });
    } },

    // 16. Tren Yolculuğu: rolling rumble and "ta-dam, ta-dam" over the rail joints
    train: { level: 0.62, build: (v) => {
        const roll = v.gain(0.8);
        v.noise('brown', v.filter('lowpass', 600, 0.5, roll));
        v.lfo(1.33, 0.12, roll.gain);
        v.noise('pink', v.filter('bandpass', 1100, 0.6, v.gain(0.16)));
        const clack = (t, strength) => {
            v.burst('white', t, { decay: 0.07, peak: 5 * strength, to: v.filter('bandpass', 850, 2, v.bus) });
            v.burst('white', t, { decay: 0.03, peak: 2 * strength, to: v.filter('bandpass', 2600, 3, v.bus) });
            v.tone(150, t, { decay: 0.12, peak: 0.4 * strength, glide: 85 });
        };
        v.repeat((t) => {
            clack(t, 1);
            clack(t + 0.17, 0.75);
            clack(t + 0.62, 0.9);
            clack(t + 0.79, 0.65);
            return 1.5;
        }, 0.4);
    } },

    // 17. Ritmik Su Damlaları: steady drops with a rising "bloop" and a cave echo
    drop: { level: 0.36, fadeIn: 0.05, build: (v) => {
        const cave = v.echo(0.23, 0.42, 0.45);
        const pitches = [720, 720, 960, 720, 720, 1130];
        let n = 0;
        v.repeat((t) => {
            const f = pitches[n++ % pitches.length] * rand(0.98, 1.02);
            v.tone(f * 1.9, t, { attack: 0.0015, decay: 0.012, peak: 0.12, to: cave }); // surface tick
            v.tone(f, t + 0.018, { attack: 0.005, decay: 0.16, peak: 0.42, glide: f * 1.75, glideTime: 0.09, to: cave });
            return 0.9;
        }, 0.1);
    } },

    // 18. Zen Kuş Sesleri: several birds answering each other with whole phrases
    birds: { level: 0.65, build: (v) => {
        v.noise('pink', v.filter('bandpass', 900, 0.4, v.gain(0.07)));
        const chirp = (to, t, from, end, length, peak) =>
            v.tone(from, t, { attack: length * 0.3, decay: length, peak, glide: end, glideTime: length * 1.1, to });
        const songs = [
            // Falling whistles
            (to, t, k) => {
                const count = 3 + Math.floor(Math.random() * 3);
                for (let i = 0; i < count; i++) chirp(to, t + i * 0.21, 4900 * k, 3100 * k, 0.12, 0.2);
                return count * 0.21;
            },
            // Trill
            (to, t, k) => {
                const count = 9 + Math.floor(Math.random() * 7);
                for (let i = 0; i < count; i++) chirp(to, t + i * 0.062, 3900 * k, 4700 * k, 0.035, 0.08 + 0.1 * (i / count));
                return count * 0.062;
            },
            // Up-down warble
            (to, t, k) => {
                [[2700, 3600], [3500, 2900], [3000, 4200], [4100, 3300]].forEach(([a, b], i) => chirp(to, t + i * 0.15, a * k, b * k, 0.11, 0.18));
                return 0.6;
            },
            // Slow two-note call
            (to, t, k) => {
                chirp(to, t, 2650 * k, 2560 * k, 0.24, 0.17);
                chirp(to, t + 0.36, 2150 * k, 2080 * k, 0.34, 0.17);
                return 0.8;
            },
        ];
        const birds = [-0.7, 0.1, 0.75].map((side, i) => ({
            to: v.echo(0.19 + i * 0.05, 0.25, 0.16, v.pan(side)),
            pitch: [0.92, 1.05, 1.2][i],
        }));
        v.repeat((t) => {
            const bird = pick(birds);
            return pick(songs)(bird.to, t, bird.pitch * rand(0.97, 1.03)) + rand(0.4, 2);
        }, 0.2);
    } },

    // 19. Tibetan Zen Çanı: inharmonic partials, each a slowly beating pair
    zenbowl: { level: 0.66, fadeIn: 0.05, build: (v) => {
        const partials = [[1, 1, 11, 0.5], [2.71, 0.55, 7, 0.9], [5.15, 0.25, 4, 1.4], [8.2, 0.1, 2, 2.1]];
        v.repeat((t) => {
            partials.forEach(([ratio, volume, decay, beat]) => {
                [-0.5, 0.5].forEach((side) => {
                    v.tone(216 * ratio + side * beat, t, { attack: 0.012, decay, peak: 0.16 * volume });
                });
            });
            v.burst('pink', t, { attack: 0.004, decay: 0.05, peak: 0.25, to: v.filter('lowpass', 1200, 0.5, v.bus) });
            return 9;
        }, 0.1);
    } },

    // 20. Odak Metronomu: exactly one tick per second
    metronome: { level: 0.4, fadeIn: 0.05, build: (v) => {
        v.repeat((t) => {
            v.tone(1200, t, { attack: 0.001, decay: 0.045, peak: 0.5 });
            v.tone(2900, t, { attack: 0.0005, decay: 0.012, peak: 0.15 });
            return 1;
        }, 0.1);
    } },
};

// Builds a sound into any (also an offline) context. Returns its voice.
export const buildAmbientVoice = (ctx, type, destination = ctx.destination) => {
    const sound = Object.hasOwn(AMBIENT_SOUNDS, type) ? AMBIENT_SOUNDS[type] : AMBIENT_SOUNDS.rain;
    const voice = createVoice(ctx, destination, sound);
    sound.build(voice);
    voice.begin();
    return voice;
};

// ----------------------------------------------------
// Player
// ----------------------------------------------------

let audioCtx = null;
let current = null; // { voice, timer }
let closeTimer = null;
const fading = new Set();

const closeContext = () => {
    closeTimer = null;
    const ctx = audioCtx;
    audioCtx = null;
    fading.forEach((entry) => {
        clearTimeout(entry.timer);
        entry.voice.dispose();
    });
    fading.clear();
    if (ctx) Promise.resolve(ctx.close()).catch(() => {});
};

const releaseCurrent = () => {
    if (!current) return;
    clearInterval(current.timer);
    const entry = { voice: current.voice, timer: null };
    current = null;
    entry.voice.release();
    fading.add(entry);
    entry.timer = setTimeout(() => {
        entry.voice.dispose();
        fading.delete(entry);
    }, (FADE_OUT + SCHEDULE_AHEAD) * 1000 + 80);
};

export const stopAmbientSound = () => {
    releaseCurrent();
    if (audioCtx && !closeTimer) {
        closeTimer = setTimeout(closeContext, (FADE_OUT + SCHEDULE_AHEAD) * 1000 + 150);
    }
};

export const playAmbientSound = (type) => {
    if (!type || type === 'none') return stopAmbientSound();
    try {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;

        releaseCurrent();
        // A sound picked while the last one is fading keeps the same context.
        clearTimeout(closeTimer);
        closeTimer = null;
        if (!audioCtx || audioCtx.state === 'closed') audioCtx = new AudioContext();
        if (audioCtx.state !== 'running' && audioCtx.resume) Promise.resolve(audioCtx.resume()).catch(() => {});

        const voice = buildAmbientVoice(audioCtx, type);
        voice.pump();
        current = { voice, timer: setInterval(() => voice.pump(), PUMP_MS) };
    } catch (e) {
        console.warn('Ambient sound error:', e);
    }
};
