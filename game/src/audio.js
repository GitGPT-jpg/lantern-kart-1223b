// Lantern Kart sound: everything is synthesized with WebAudio, no audio files.
// A little harbour-festival loop (marimba-ish plucks over a walking bass), an engine
// hum that follows the player's speed, and one-shot effects for race events.

export class KartAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.musicTimer = 0;
    this.step = 0;
    this.engineOsc = null;
    this.engineGain = null;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    this.master.connect(this.ctx.destination);
    // Engine: two detuned saws through a low-pass, pitch set from speed each frame.
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 70;
    const sub = this.ctx.createOscillator();
    sub.type = 'square';
    sub.frequency.value = 35;
    const subGain = this.ctx.createGain();
    subGain.gain.value = 0.5;
    this.engineOsc.connect(filter);
    sub.connect(subGain).connect(filter);
    filter.connect(this.engineGain).connect(this.master);
    this.engineOsc.start();
    sub.start();
    this.engineSub = sub;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.55;
    return this.muted;
  }

  setEngine(speedRatio, racing) {
    if (!this.ctx || !this.engineOsc) return;
    const t = this.ctx.currentTime;
    const hz = 65 + speedRatio * 175;
    this.engineOsc.frequency.setTargetAtTime(hz, t, 0.06);
    this.engineSub.frequency.setTargetAtTime(hz / 2, t, 0.06);
    this.engineGain.gain.setTargetAtTime(racing ? 0.045 + speedRatio * 0.05 : 0, t, 0.12);
  }

  tone(freq, dur, { type = 'sine', vol = 0.2, slide = 0, delay = 0 } = {}) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  noise(dur, { vol = 0.15, freq = 1200, delay = 0 } = {}) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    const gain = this.ctx.createGain();
    gain.gain.value = vol;
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t0);
  }

  beep(final) { this.tone(final ? 880 : 440, final ? 0.55 : 0.22, { type: 'square', vol: 0.16 }); }
  pickup() { [660, 880, 1320].forEach((f, i) => this.tone(f, 0.14, { type: 'triangle', vol: 0.18, delay: i * 0.06 })); }
  coin() { this.tone(1568, 0.1, { type: 'triangle', vol: 0.14 }); this.tone(2093, 0.16, { type: 'triangle', vol: 0.12, delay: 0.05 }); }
  boost() { this.noise(0.5, { vol: 0.22, freq: 900 }); this.tone(300, 0.45, { type: 'sawtooth', vol: 0.08, slide: 700 }); }
  spin() { this.tone(900, 0.5, { type: 'square', vol: 0.1, slide: -650 }); }
  bump() { this.noise(0.12, { vol: 0.2, freq: 300 }); this.tone(90, 0.15, { type: 'sine', vol: 0.25, slide: -40 }); }
  shieldUp() { this.tone(520, 0.3, { type: 'sine', vol: 0.16, slide: 420 }); }
  shieldPop() { this.noise(0.25, { vol: 0.18, freq: 2400 }); this.tone(1200, 0.2, { vol: 0.1, slide: -700 }); }
  lap(final) {
    const notes = final ? [784, 988, 1175, 1568] : [659, 880, 1047];
    notes.forEach((f, i) => this.tone(f, 0.22, { type: 'triangle', vol: 0.18, delay: i * 0.11 }));
  }
  fanfare() {
    [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) =>
      this.tone(f, 0.34, { type: 'triangle', vol: 0.2, delay: i * 0.16 }));
    this.noise(0.8, { vol: 0.06, freq: 4000, delay: 0.4 });
  }

  // Festival loop: 8th-note plucks in C major pentatonic over a I–vi–IV–V bass.
  updateMusic(dt, playing) {
    if (!this.ctx || !playing) return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    this.musicTimer = 0.21;
    const melody = [523, 0, 659, 784, 0, 659, 880, 784, 659, 0, 587, 659, 523, 0, 0, 0,
      440, 0, 523, 659, 0, 587, 659, 523, 587, 0, 494, 587, 659, 0, 0, 0];
    const bass = [131, 110, 175, 196];
    const s = this.step % 32;
    if (melody[s]) this.tone(melody[s], 0.2, { type: 'triangle', vol: 0.07 });
    if (s % 8 === 0) this.tone(bass[(s / 8) | 0], 0.5, { type: 'sine', vol: 0.13 });
    if (s % 4 === 2) this.noise(0.04, { vol: 0.025, freq: 6000 });
    this.step++;
  }
}
