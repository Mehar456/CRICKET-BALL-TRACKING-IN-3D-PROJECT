/**
 * Realistic Procedural Cricket Stadium Audio & Simple Commentary Engine
 * ---------------------------------------------------------------------
 * Zero external audio files required — uses Web Audio API layered filters +
 * natural browser voice selection (prefers crisp Neural/Google/UK/IN voices):
 *  - Soft natural stadium crowd bed (gentle buzz when audio unlocked)
 *  - Layered stadium crowd roar + claps on SIXER! / FOUR!
 *  - Dramatic collective gasp + groan on OUT! / WICKET!
 *  - Bowler release whoosh, pitch bounce thud, willow bat crack, stumps clatter
 *  - Simple energetic cricket commentary + live subtitle callback
 */

function pickBestVoice() {
  if (typeof window === 'undefined' || !window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (!voices.length) return null;

  const preferred = [
    'Microsoft Prabhat',
    'Microsoft Neerja',
    'Google UK English Male',
    'Microsoft Ryan Online',
    'Microsoft Guy Online',
    'Rishi',
    'Daniel',
    'Oliver',
    'Google US English',
    'Samantha',
  ];
  for (const name of preferred) {
    const match = voices.find((v) => v.name.includes(name));
    if (match) return match;
  }
  return (
    voices.find((v) => /en-IN/i.test(v.lang)) ||
    voices.find((v) => /en-(GB|AU)/i.test(v.lang)) ||
    voices.find((v) => /^en/i.test(v.lang)) ||
    voices[0]
  );
}

const LINES = {
  release: [
    'Here he comes — bowls it in!',
    'In comes the bowler, ready to go!',
    'Good rhythm, here comes the delivery!',
  ],
  dot: [
    'Well bowled! Straight through to the keeper.',
    'Good length, no run taken.',
    'Dot ball — tight line from the bowler.',
  ],
  drive: [
    'Crisp drive! Right out of the middle of the bat!',
    'Lovely cover drive — textbook balance!',
  ],
  defend: [
    'Solid forward defence, right behind the line.',
    'Dead bat — played with soft hands.',
  ],
  pull: [
    'Short ball pulled away with power!',
    'Swivels and pulls it nicely!',
  ],
  cut: [
    'Short and wide — cut away cleanly!',
    'Sharp square cut off the back foot!',
  ],
  leave: [
    'Good judgement — leaves it safely outside off.',
    'Watchful leave, lets it go through to the keeper.',
  ],
  run: [
    'Tucked into the gap for a quick single!',
    'Nice placement — rotates the strike!',
  ],
  four: [
    'Cracking shot! That races away for FOUR!',
    'Beautiful timing — FOUR runs!',
    'Clean strike through the gap — FOUR!',
  ],
  six: [
    'SIXER! That has gone miles into the stands!',
    'MASSIVE SIXER! What a clean hit!',
    'BOOM! Huge SIXER — the crowd goes wild!',
  ],
  bowled: [
    'OUT! Clean bowled! Timber! The finger goes up!',
    'OUT! Shattered the stumps — what a delivery!',
  ],
  caught: [
    'OUT! Up in the air and TAKEN! Huge wicket!',
    'OUT! What a catch — the umpire raises the finger!',
  ],
  lbw_out: [
    'OUT! Plumb in front! Up goes the finger!',
    'OUT! Hitting middle stump — big breakthrough!',
  ],
  howzat: [
    'HOWZAT!! Big shout for LBW!',
    'HOWZAT!! Oh, that hit the pad right in front!',
    'HOWZAT!! Massive appeal from the bowler!',
  ],
  not_out: [
    'NOT OUT! The batsman survives — big relief!',
    'NOT OUT! Good call by the umpire!',
  ],
  umpires_call: [
    "UMPIRE'S CALL! That was razor close!",
    "Oh, so tight — it stays UMPIRE'S CALL!",
  ],
};

function pickLine(key) {
  const arr = LINES[key] || [];
  if (!arr.length) return '';
  return arr[Math.floor(Math.random() * arr.length)];
}

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.pinkBuffer = null;
    this.whiteBuffer = null;
    this.ambienceNode = null;
    this.ambienceGain = null;
    this.captionCallback = null;
    this.voiceReady = false;
    this.sixerAudio = null;
    this.sixerBuffer = null;
    this.sixerSource = null;
    this.sixerLoading = false;
    this.sixerAudioUrl = `${import.meta.env?.BASE_URL || '/'}audio/sixer.mp3`;

    this.fourAudio = null;
    this.fourBuffer = null;
    this.fourSource = null;
    this.fourLoading = false;
    this.fourAudioUrl = `${import.meta.env?.BASE_URL || '/'}audio/four.mp3`;

    this.buildupAudio = null;
    this.buildupBuffer = null;
    this.buildupSource = null;
    this.buildupLoading = false;
    this.buildupAudioUrl = `${import.meta.env?.BASE_URL || '/'}audio/buildup.mp3`;

    if (typeof window !== 'undefined' && typeof Audio !== 'undefined') {
      this.sixerAudio = new Audio(this.sixerAudioUrl);
      this.sixerAudio.preload = 'auto';
      this.sixerAudio.volume = 1.0;

      this.fourAudio = new Audio(this.fourAudioUrl);
      this.fourAudio.preload = 'auto';
      this.fourAudio.volume = 1.0;
    }

    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = () => {
        this.voiceReady = true;
      };
    }
  }

  onCaption(cb) {
    this.captionCallback = cb;
  }

  _emitCaption(text) {
    if (this.captionCallback && text) this.captionCallback(text);
  }

  ensureContext() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.whiteBuffer = this._createWhiteNoise(2.5);
      this.pinkBuffer = this._createPinkNoise(3.5);
      this._startAmbience();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this._preloadClip('sixer', this.sixerAudioUrl);
    this._preloadClip('four', this.fourAudioUrl);
    this._preloadClip('buildup', this.buildupAudioUrl);
    return this.ctx;
  }

  /** Pre-decode MP3 clips into Web Audio buffers for instant zero-latency playback! */
  async _preloadClip(kind, url) {
    if (!this.ctx) return;
    const bufKey = `${kind}Buffer`;
    const loadKey = `${kind}Loading`;
    if (this[bufKey] || this[loadKey]) return;
    this[loadKey] = true;
    try {
      const res = await fetch(url);
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || ct.includes('text/html')) return;
      const arr = await res.arrayBuffer();
      this[bufKey] = await this.ctx.decodeAudioData(arr);
    } catch {
      // HTML5 Audio fallback remains ready
    } finally {
      this[loadKey] = false;
    }
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    if (this.ambienceGain && this.ctx) {
      this.ambienceGain.gain.setTargetAtTime(this.enabled ? 0.032 : 0.0, this.ctx.currentTime, 0.15);
    }
    if (!this.enabled && typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    if (!this.enabled && this.sixerAudio) {
      this.sixerAudio.pause();
      this.sixerAudio.currentTime = 0;
    }
    if (!this.enabled && this.sixerSource) {
      try { this.sixerSource.stop(); } catch {}
      this.sixerSource = null;
    }
    if (!this.enabled && this.fourAudio) {
      this.fourAudio.pause();
      this.fourAudio.currentTime = 0;
    }
    if (!this.enabled && this.fourSource) {
      try { this.fourSource.stop(); } catch {}
      this.fourSource = null;
    }
    if (!this.enabled && this.buildupAudio) {
      this.buildupAudio.pause();
      this.buildupAudio.currentTime = 0;
    }
    if (!this.enabled && this.buildupSource) {
      try { this.buildupSource.stop(); } catch {}
      this.buildupSource = null;
    }
  }

  _createWhiteNoise(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  /** Warm pink noise sounds dramatically more like a real human stadium crowd than harsh white noise! */
  _createPinkNoise(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const out = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
      b6 = white * 0.115926;
    }
    return buf;
  }

  /** Continuous soft stadium crowd murmur bed so the ground feels naturally alive! */
  _startAmbience() {
    if (!this.ctx || !this.pinkBuffer || this.ambienceNode) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(620, this.ctx.currentTime);
    filter.Q.setValueAtTime(0.65, this.ctx.currentTime);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(this.enabled ? 0.032 : 0.0, this.ctx.currentTime);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
    this.ambienceNode = src;
    this.ambienceGain = gain;
  }

  /** Energetic speech synthesis with natural voice + pitch/rate control. */
  speak(text, { rate = 1.04, pitch = 1.08, volume = 0.95 } = {}) {
    if (!text) return;
    this._emitCaption(text);
    if (!this.enabled || typeof window === 'undefined' || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      const voice = pickBestVoice();
      if (voice) utter.voice = voice;
      utter.rate = rate;
      utter.pitch = pitch;
      utter.volume = volume;
      window.speechSynthesis.speak(utter);
    } catch {
      // Fail gracefully if speech API unavailable
    }
  }

  /** Subtle layered applause claps scattered across duration. */
  _playClapBurst(startOffset, count = 14, peakGain = 0.07) {
    if (!this.ctx || !this.whiteBuffer) return;
    const now = this.ctx.currentTime + startOffset;
    for (let i = 0; i < count; i++) {
      const t = now + Math.random() * 1.4;
      const src = this.ctx.createBufferSource();
      src.buffer = this.whiteBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1400 + Math.random() * 900, t);
      filter.Q.setValueAtTime(2.2, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(peakGain * (0.5 + Math.random() * 0.5), t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      src.connect(filter);
      filter.connect(g);
      g.connect(this.ctx.destination);
      src.start(t);
      src.stop(t + 0.065);
    }
  }

  /** Natural warm layered crowd cheer / stadium roar (huge on SIXER!). */
  playCrowdRoar(intensity = 1.0, duration = 2.6) {
    const ctx = this.ensureContext();
    if (!ctx || !this.pinkBuffer) return;
    const now = ctx.currentTime;

    // Layer 1: deep chesty stadium roar
    const low = ctx.createBufferSource();
    low.buffer = this.pinkBuffer;
    low.loop = true;
    const lowF = ctx.createBiquadFilter();
    lowF.type = 'lowpass';
    lowF.frequency.setValueAtTime(420, now);
    lowF.frequency.linearRampToValueAtTime(980, now + 0.45);
    lowF.frequency.linearRampToValueAtTime(520, now + duration);
    const lowG = ctx.createGain();
    lowG.gain.setValueAtTime(0.001, now);
    lowG.gain.linearRampToValueAtTime(0.28 * intensity, now + 0.28);
    lowG.gain.setValueAtTime(0.24 * intensity, now + duration * 0.55);
    lowG.gain.exponentialRampToValueAtTime(0.001, now + duration);
    low.connect(lowF);
    lowF.connect(lowG);
    lowG.connect(ctx.destination);
    low.start(now);
    low.stop(now + duration + 0.08);

    // Layer 2: bright cheering voices shimmer
    const hi = ctx.createBufferSource();
    hi.buffer = this.pinkBuffer;
    hi.loop = true;
    const hiF = ctx.createBiquadFilter();
    hiF.type = 'bandpass';
    hiF.frequency.setValueAtTime(980, now);
    hiF.frequency.linearRampToValueAtTime(1650, now + 0.4);
    hiF.frequency.linearRampToValueAtTime(920, now + duration);
    hiF.Q.setValueAtTime(1.1, now);
    const hiG = ctx.createGain();
    hiG.gain.setValueAtTime(0.001, now);
    hiG.gain.linearRampToValueAtTime(0.16 * intensity, now + 0.22);
    hiG.gain.exponentialRampToValueAtTime(0.001, now + duration);
    hi.connect(hiF);
    hiF.connect(hiG);
    hiG.connect(ctx.destination);
    hi.start(now);
    hi.stop(now + duration + 0.08);

    // Layer 3: realistic scattered hand-claps
    this._playClapBurst(0.12, Math.round(16 * intensity), 0.065 * intensity);
  }

  /** Dramatic collective gasp + groan on OUT / Wicket! */
  playCrowdGaspAndGroan(duration = 2.0) {
    const ctx = this.ensureContext();
    if (!ctx || !this.pinkBuffer) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(860, now);        // Quick sharp "OH!"
    filter.frequency.exponentialRampToValueAtTime(340, now + duration);
    filter.Q.setValueAtTime(1.2, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32, now + 0.14);
    g.gain.linearRampToValueAtTime(0.18, now + 0.65);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(g);
    g.connect(ctx.destination);
    src.start(now);
    src.stop(now + duration + 0.08);
  }

  playRelease() {
    const ctx = this.ensureContext();
    if (!ctx || !this.whiteBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(880, now);
    filter.frequency.exponentialRampToValueAtTime(300, now + 0.15);
    filter.Q.setValueAtTime(1.5, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.10, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(filter);
    filter.connect(g);
    g.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.18);
    this._emitCaption(pickLine('release'));
  }

  playBounce() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.09);
    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  playBatCrack(intensity = 1.0) {
    const ctx = this.ensureContext();
    if (!ctx || !this.whiteBuffer) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(610 * (0.9 + 0.2 * intensity), now);
    osc.frequency.exponentialRampToValueAtTime(180, now + 0.065);
    gain.gain.setValueAtTime(0.34 * intensity, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.085);

    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2250, now);
    filter.Q.setValueAtTime(2.6, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.28 * intensity, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.036);
    src.connect(filter);
    filter.connect(ng);
    ng.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.042);
  }

  playStumps() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [0, 0.045, 0.095].forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(980 - idx * 140, now + offset);
      osc.frequency.exponentialRampToValueAtTime(240, now + offset + 0.055);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1350 - idx * 180, now + offset);
      filter.Q.setValueAtTime(3.0, now + offset);
      gain.gain.setValueAtTime(0.30, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.065);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.075);
    });
  }

  /** Stop any currently playing real commentary clip so audio never overlaps. */
  _stopBoundaryClips() {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    ['sixerSource', 'fourSource', 'buildupSource'].forEach((k) => {
      if (this[k]) { try { this[k].stop(); } catch {} this[k] = null; }
    });
    ['sixerAudio', 'fourAudio', 'buildupAudio'].forEach((k) => {
      if (this[k]) { this[k].pause(); this[k].currentTime = 0; }
    });
  }

  /** Play the real shared pre-delivery commentary (`buildup.mp3`) if extracted, else crisp fallback. */
  playBuildup() {
    this._emitCaption('Fine leg inside the circle… looking for power!');
    if (!this.enabled) return;
    this._stopBoundaryClips();
    const ctx = this.ensureContext();
    if (ctx && this.buildupBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.buildupBuffer;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.85, ctx.currentTime);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(0);
      this.buildupSource = src;
      return;
    }
    this.speak(pickLine('release'), { rate: 1.04, pitch: 1.06, volume: 0.92 });
  }

  /** Crisp shot-specific commentary for drive / defend / pull / cut / leave / run. */
  playShotCommentary(shot = 'defend', outcome = 'DOT') {
    if (outcome === 'SIX') { this.playSixer(); return; }
    if (outcome === 'FOUR') { this.playFour(); return; }
    if (outcome === 'RUN') {
      this.playCrowdRoar(0.45, 1.4);
      this.speak(pickLine('run'), { rate: 1.06, pitch: 1.08, volume: 0.95 });
      return;
    }
    const key = LINES[shot] ? shot : 'dot';
    this.speak(pickLine(key), { rate: 1.05, pitch: 1.06, volume: 0.95 });
  }

  /** Read the live Pitch & Weather Report aloud like a broadcast presenter. */
  playReport(text) {
    this._stopBoundaryClips();
    this.speak(text, { rate: 0.98, pitch: 1.02, volume: 0.98 });
  }

  /** Play ONLY your exact trimmed SIXER commentary + stadium roar (`sixer.mp3`) — no robotic voice! */
  playSixer() {
    this._emitCaption('SIXER! Kohli goes down the ground... out of the ground!');
    if (!this.enabled) return;
    this._stopBoundaryClips();
    const ctx = this.ensureContext();
    if (ctx && this.sixerBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.sixerBuffer;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(1.0, ctx.currentTime);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(0);
      this.sixerSource = src;
      return;
    }
    if (this.sixerAudio) {
      try {
        this.sixerAudio.volume = 1.0;
        this.sixerAudio.play().catch(() => {});
      } catch {}
    }
  }

  /** Play ONLY your exact trimmed FOUR commentary + stadium roar (`four.mp3`) — no robotic voice! */
  playFour() {
    this._emitCaption("FOUR! He's found the gap — another jewel to his crown!");
    if (!this.enabled) return;
    this._stopBoundaryClips();
    const ctx = this.ensureContext();
    if (ctx && this.fourBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.fourBuffer;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(1.0, ctx.currentTime);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(0);
      this.fourSource = src;
      return;
    }
    if (this.fourAudio) {
      try {
        this.fourAudio.volume = 1.0;
        this.fourAudio.play().catch(() => {});
      } catch {}
    }
  }

  /** Energetic bowler "HOWZAT!" shout on pad-impact / LBW appeal! */
  playHowzat() {
    this.playCrowdGaspAndGroan(1.3);
    this.speak(pickLine('howzat'), { rate: 1.15, pitch: 1.24, volume: 1.0 });
  }

  /** Subtle dot ball commentary (no loud cheer). */
  playDotBall() {
    this._emitCaption(pickLine('dot'));
  }

  /** Back-compat alias kept for existing callers. */
  playCrowdCheer(duration = 2.0) {
    this.playCrowdRoar(0.9, duration);
  }

  /** Energetic OUT / NOT OUT / UMPIRE'S CALL voice + stadium reaction! */
  playUmpireDecision(decision = 'NOT OUT', kind = 'lbw') {
    const d = decision.toUpperCase();
    const ctx = this.ensureContext();

    if (ctx) {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      if (d === 'OUT') {
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(220, now + 0.24);
      } else if (d === "UMPIRE'S CALL") {
        osc.frequency.setValueAtTime(480, now);
        osc.frequency.setValueAtTime(540, now + 0.12);
      } else {
        osc.frequency.setValueAtTime(420, now);
        osc.frequency.exponentialRampToValueAtTime(640, now + 0.20);
      }
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.28);
    }

    if (d === 'OUT') {
      this.playCrowdGaspAndGroan(2.2);
      const lineKey = kind === 'bowled' ? 'bowled' : kind === 'caught' ? 'caught' : 'lbw_out';
      this.speak(pickLine(lineKey), { rate: 1.12, pitch: 1.20, volume: 1.0 });
    } else if (d === "UMPIRE'S CALL") {
      this.playCrowdRoar(0.55, 1.5);
      this.speak(pickLine('umpires_call'), { rate: 1.02, pitch: 1.06, volume: 0.96 });
    } else {
      this.playCrowdRoar(0.75, 1.8);
      this.speak(pickLine('not_out'), { rate: 1.04, pitch: 1.02, volume: 0.95 });
    }
  }
}

export const sound = new SoundEngine();
