/**
 * Pure Web Audio API Ambient Sound Engine & Chime Synthesizer (0 MB, offline, royalty-free)
 * Supports: off | rain | brown | fire
 */

export const AMBIENT_TRACKS = [
  { id: 'off', label: 'Im lặng', emoji: '🔇' },
  { id: 'rain', label: 'Tiếng mưa', emoji: '🌧️' },
  { id: 'brown', label: 'Ồn nâu', emoji: '🎧' },
  { id: 'fire', label: 'Lửa trại', emoji: '🔥' },
];

let audioCtx = null;
let masterGain = null;
let activeNodes = [];
let crackleTimer = null;
let currentTrack = 'off';
let currentVolume = 0.4;

function ensureContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = currentVolume;
    masterGain.connect(audioCtx.destination);
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function makeNoiseBuffer(ctx, kind = 'white', seconds = 3) {
  const length = ctx.sampleRate * seconds;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  if (kind === 'brown') {
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
  } else if (kind === 'pink') {
    let b0 = 0; let b1 = 0; let b2 = 0; let b3 = 0; let b4 = 0; let b5 = 0; let b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09;
      b6 = white * 0.115926;
    }
  } else {
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.35;
    }
  }
  return buffer;
}

function clearActiveNodes() {
  if (crackleTimer) {
    clearInterval(crackleTimer);
    crackleTimer = null;
  }
  for (const node of activeNodes) {
    try {
      if (typeof node.stop === 'function') node.stop();
      node.disconnect();
    } catch {
      // ignore already stopped
    }
  }
  activeNodes = [];
}

export function stopAmbient() {
  clearActiveNodes();
  currentTrack = 'off';
}

export function setAmbientTrack(trackId) {
  const valid = AMBIENT_TRACKS.some((t) => t.id === trackId) ? trackId : 'off';
  clearActiveNodes();
  currentTrack = valid;
  if (valid === 'off') return currentTrack;

  const ctx = ensureContext();
  if (!ctx || !masterGain) return 'off';

  masterGain.gain.setTargetAtTime(currentVolume, ctx.currentTime, 0.08);

  if (valid === 'rain') {
    const src = ctx.createBufferSource();
    src.buffer = makeNoiseBuffer(ctx, 'pink', 4);
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1150;
    filter.Q.value = 0.45;

    const soft = ctx.createBiquadFilter();
    soft.type = 'lowpass';
    soft.frequency.value = 2600;

    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.12;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 220;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const g = ctx.createGain();
    g.gain.value = 0.65;

    src.connect(filter);
    filter.connect(soft);
    soft.connect(g);
    g.connect(masterGain);

    src.start();
    lfo.start();
    activeNodes.push(src, filter, soft, lfo, lfoGain, g);
  } else if (valid === 'brown') {
    const src = ctx.createBufferSource();
    src.buffer = makeNoiseBuffer(ctx, 'brown', 4);
    src.loop = true;

    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 420;

    const g = ctx.createGain();
    g.gain.value = 0.85;

    src.connect(low);
    low.connect(g);
    g.connect(masterGain);

    src.start();
    activeNodes.push(src, low, g);
  } else if (valid === 'fire') {
    const rumble = ctx.createBufferSource();
    rumble.buffer = makeNoiseBuffer(ctx, 'brown', 3);
    rumble.loop = true;

    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 190;

    const rg = ctx.createGain();
    rg.gain.value = 0.8;

    rumble.connect(low);
    low.connect(rg);
    rg.connect(masterGain);
    rumble.start();
    activeNodes.push(rumble, low, rg);

    // Gentle randomized hearth crackles
    crackleTimer = setInterval(() => {
      if (currentTrack !== 'fire' || !audioCtx || !masterGain) return;
      if (Math.random() > 0.52) return;
      const now = audioCtx.currentTime;
      const dur = 0.018 + Math.random() * 0.032;
      const buf = audioCtx.createBuffer(1, Math.floor(audioCtx.sampleRate * dur), audioCtx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) {
        ch[i] = (Math.random() * 2 - 1) * (1 - i / ch.length);
      }
      const pop = audioCtx.createBufferSource();
      pop.buffer = buf;
      const bp = audioCtx.createBiquadFilter();
      bp.type = 'highpass';
      bp.frequency.value = 1800 + Math.random() * 1400;
      const pg = audioCtx.createGain();
      pg.gain.setValueAtTime(0.08 + Math.random() * 0.14, now);
      pg.gain.exponentialRampToValueAtTime(0.001, now + dur);
      pop.connect(bp);
      bp.connect(pg);
      pg.connect(masterGain);
      pop.start(now);
    }, 240);
  }

  return currentTrack;
}

export function setAmbientVolume(vol) {
  currentVolume = Math.min(1, Math.max(0, Number(vol) || 0));
  if (masterGain && audioCtx) {
    masterGain.gain.setTargetAtTime(currentVolume, audioCtx.currentTime, 0.05);
  }
  return currentVolume;
}

export function getAmbientState() {
  return { track: currentTrack, volume: currentVolume };
}

export function playStudyChime(kind = 'focus_done') {
  try {
    const ctx = ensureContext();
    if (!ctx) return;
    const notes = kind === 'break_done'
      ? [659.25, 783.99, 1046.5]
      : [523.25, 659.25, 783.99, 987.77];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = ctx.currentTime + i * 0.16;
      gain.gain.setValueAtTime(0.09, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  } catch {
    // ignore audio autoplay block
  }
}
