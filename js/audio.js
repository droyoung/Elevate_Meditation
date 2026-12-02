// Synthesised audio: singing-bowl bell, soft chime, ambient soundscapes, and text-to-speech guidance.
let ctx = null;
let master = null;
let ambient = null;

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// Must be called from a user gesture so audio is allowed to play later.
export function unlock() { ac(); }

function partials(f0, list, gain) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + 0.02;
  for (const [ratio, amp, decay] of list) {
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.value = f0 * ratio;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(amp * gain, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + decay + 0.1);
  }
}

export const bell = () => partials(196, [[1, 1, 7], [2.76, 0.45, 4.5], [5.4, 0.22, 2.8], [8.93, 0.1, 1.6]], 0.3);
export const chime = () => partials(880, [[1, 1, 1.6], [2.0, 0.3, 1.0]], 0.08);

function noiseBuffer(c, kind, seconds = 8) {
  const len = c.sampleRate * seconds;
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let last = 0;
    // Generate `fade` extra samples that continue past the end, then blend that tail into the head.
    // At the loop point the signal jumps from d[len-1] to d[0] == tail[0], which follows on naturally.
    const fade = Math.floor(c.sampleRate * 1.0);
    const tail = new Float32Array(fade);
    const next = () => {
      const w = Math.random() * 2 - 1;
      if (kind === 'white') return w * 0.5;
      last = (last + 0.02 * w) / 1.02; // brown
      return last * 3.5;
    };
    for (let i = 0; i < len; i++) d[i] = next();
    for (let i = 0; i < fade; i++) tail[i] = next();
    for (let i = 0; i < fade; i++) {
      const u = i / fade; // equal-power crossfade keeps loudness constant
      d[i] = d[i] * Math.sin(u * Math.PI / 2) + tail[i] * Math.cos(u * Math.PI / 2);
    }
  }
  return buf;
}

// Continuous noise generated sample-by-sample: no loop point, so nothing can repeat or pulse.
const NOISE_WORKLET = `
class NoiseGen extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.kind = o.processorOptions.kind;
    this.last = [0, 0];
    this.alive = true;
    this.port.onmessage = () => { this.alive = false; };
  }
  process(_in, outs) {
    const out = outs[0];
    for (let c = 0; c < out.length; c++) {
      const d = out[c];
      let l = this.last[c] || 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        if (this.kind === 'white') d[i] = w * 0.5;
        else { l = (l + 0.02 * w) / 1.02; d[i] = l * 3.5; }
      }
      this.last[c] = l;
    }
    return this.alive;
  }
}
registerProcessor('stillpoint-noise', NoiseGen);`;

let workletModule = null;
async function noiseSource(c, kind) {
  if (c.audioWorklet) {
    try {
      workletModule ||= c.audioWorklet.addModule(URL.createObjectURL(new Blob([NOISE_WORKLET], { type: 'application/javascript' })));
      await workletModule;
      return new AudioWorkletNode(c, 'stillpoint-noise', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { kind } });
    } catch (e) {
      console.warn('AudioWorklet unavailable, using a looped buffer', e);
      workletModule = null;
    }
  }
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c, kind, 20);
  src.loop = true;
  src.start();
  return src;
}

function stopNode(n) {
  try { n.port?.postMessage('stop'); } catch { /* ignore */ }
  try { n.stop?.(); } catch { /* already stopped */ }
  try { n.disconnect(); } catch { /* ignore */ }
}

export function startAmbient(kind, volume = 0.4) {
  stopAmbient(0);
  if (kind === 'none') return;
  const c = ac();
  if (!c) return;
  const out = c.createGain();
  out.gain.setValueAtTime(0, c.currentTime);
  out.gain.linearRampToValueAtTime(volume, c.currentTime + 3); // gentle fade-in once, at session start
  out.connect(master);
  const amb = { out, nodes: [] };
  ambient = amb;
  noiseSource(c, kind === 'rain' ? 'white' : 'brown').then((src) => {
    if (ambient !== amb) { stopNode(src); return; } // stopped while loading
    amb.nodes.push(src);
    if (kind === 'rain') {
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000;
      const g = c.createGain(); g.gain.value = 0.35;
      src.connect(hp).connect(lp).connect(g).connect(out);
    } else if (kind === 'ocean') {
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
      // Two slow swells at unrelated rates give irregular, natural-sounding waves instead of a regular pulse.
      const swell = c.createGain(); swell.gain.value = 0.6;
      for (const [freq, amount] of [[0.071, 0.22], [0.113, 0.14]]) {
        const lfo = c.createOscillator(); lfo.frequency.value = freq;
        const depth = c.createGain(); depth.gain.value = amount;
        lfo.connect(depth).connect(swell.gain);
        lfo.start(c.currentTime + Math.random() * 5);
        amb.nodes.push(lfo);
      }
      src.connect(lp).connect(swell).connect(out);
    } else {
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
      src.connect(lp).connect(out);
    }
  });
}

export function stopAmbient(fadeSec = 2.5) {
  if (!ambient || !ctx) return;
  const { out, nodes } = ambient;
  ambient = null;
  const t = ctx.currentTime;
  out.gain.cancelScheduledValues(t);
  out.gain.setValueAtTime(out.gain.value, t);
  out.gain.linearRampToValueAtTime(0, t + fadeSec);
  setTimeout(() => { nodes.forEach(stopNode); try { out.disconnect(); } catch { /* ignore */ } }, fadeSec * 1000 + 100);
}

export const ttsSupported = () => 'speechSynthesis' in window;

// Voices load asynchronously in most browsers; resolve once they are available.
export function listVoices() {
  if (!ttsSupported()) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
}

// Calm-sounding defaults when the user hasn't chosen a voice.
const PREFERRED = /natural|online|aria|jenny|libby|sonia|emma|ava|google uk english female|samantha|serena|karen/i;
export function defaultVoice(voices) {
  const en = voices.filter((v) => v.lang?.toLowerCase().startsWith('en'));
  return en.find((v) => PREFERRED.test(v.name)) || en[0] || voices[0] || null;
}

let voiceCache = { uri: undefined, voice: null };
function resolveVoice(uri) {
  if (voiceCache.uri === uri && voiceCache.voice) return voiceCache.voice;
  const vs = speechSynthesis.getVoices();
  const v = (uri && vs.find((x) => x.voiceURI === uri)) || defaultVoice(vs);
  voiceCache = { uri, voice: v };
  return v;
}
if (ttsSupported()) speechSynthesis.addEventListener('voiceschanged', () => { voiceCache = { uri: undefined, voice: null }; });

export function speak(text, { rate = 0.9, pitch = 0.95, volume = 0.9, voiceURI = '' } = {}) {
  if (!ttsSupported()) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = resolveVoice(voiceURI);
  if (v) { u.voice = v; u.lang = v.lang; }
  u.rate = rate;
  u.pitch = pitch;
  u.volume = volume;
  speechSynthesis.speak(u);
}

export function stopSpeech() {
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
