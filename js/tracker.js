// Camera + MediaPipe Face Landmarker + Pose Landmarker. Produces one compact "frame" of features per detection.
// All processing happens on-device; no image data leaves this module except averaged values
// (skin colour for beta heart rate, a chest brightness profile for breathing).

const MP_VERSION = '0.10.14';
const MP_CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MODELS = {
  face: {
    local: 'models/face_landmarker.task', // optional: bundle for offline use (see README)
    remote: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  },
  pose: {
    local: 'models/pose_landmarker_lite.task',
    remote: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  },
};

const DETECT_INTERVAL_MS = 60; // ~16 fps for face + body is plenty for breathing and saves battery
const SAMPLE_W = 320;
const SAMPLE_H = 240;
const RAD2DEG = 180 / Math.PI;
const VIS = 0.5; // minimum landmark visibility to trust a body point

// Blendshapes that are not about the eyes; used for overall facial activity and facial movement.
const FACE_KEYS = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight', 'noseSneerLeft', 'noseSneerRight',
  'jawForward', 'jawLeft', 'jawRight', 'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight',
  'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel', 'mouthLeft', 'mouthRight',
  'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker',
  'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
  'mouthStretchLeft', 'mouthStretchRight',
  'mouthUpperUpLeft', 'mouthUpperUpRight',
];

let modelsPromise = null;

async function loadModels() {
  const { FaceLandmarker, PoseLandmarker, FilesetResolver } = await import(`${MP_CDN}/vision_bundle.mjs`);
  const fileset = await FilesetResolver.forVisionTasks(`${MP_CDN}/wasm`);
  const create = async (Task, model, opts) => {
    let lastErr;
    for (const [path, delegate] of [[model.local, 'GPU'], [model.local, 'CPU'], [model.remote, 'GPU'], [model.remote, 'CPU']]) {
      try {
        return await Task.createFromOptions(fileset, { ...opts, baseOptions: { modelAssetPath: path, delegate } });
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr;
  };
  const face = await create(FaceLandmarker, MODELS.face, {
    runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
  });
  let pose = null;
  try {
    pose = await create(PoseLandmarker, MODELS.pose, { runningMode: 'VIDEO', numPoses: 1 });
  } catch (e) {
    console.warn('Body tracking unavailable; breathing will use head motion only', e);
  }
  return { face, pose };
}

function getModels() {
  if (!modelsPromise) {
    modelsPromise = loadModels().catch((e) => {
      modelsPromise = null; // allow retry
      throw e;
    });
  }
  return modelsPromise;
}

class Emitter {
  constructor() { this.listeners = new Set(); }
  onFrame(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(f) { for (const fn of this.listeners) fn(f); }
}

// Tracks small vertical movements of the upper chest from the brightness profile of a fixed image region
// below the shoulders (chest rises on inhale, falls on exhale). The region is re-anchored periodically;
// an offset keeps the signal continuous across re-anchoring.
class ChestMotion {
  constructor() { this.reset(); }
  reset() { this.roi = null; this.ref = null; this.refT = 0; this.offset = 0; this.last = 0; }
  update(img, t, shoulders) {
    if (!shoulders) { this.reset(); return null; }
    const needAnchor = !this.roi || t - this.refT > 15000 || Math.abs(this.last) > 3;
    if (needAnchor) {
      const { lx, rx, y, swPx } = shoulders;
      const x0 = Math.round(Math.min(lx, rx) + 0.2 * Math.abs(rx - lx));
      const x1 = Math.round(Math.max(lx, rx) - 0.2 * Math.abs(rx - lx));
      const y0 = Math.round(y + 0.08 * swPx);
      const y1 = Math.round(Math.min(SAMPLE_H - 1, y + 0.6 * swPx));
      if (x1 - x0 < 10 || y1 - y0 < 14) { this.reset(); return null; }
      const roi = { x0: Math.max(0, x0), x1: Math.min(SAMPLE_W - 1, x1), y0: Math.max(0, y0), y1 };
      const prof = rowProfile(img, roi);
      if (this.roi) this.offset += this.last; // keep continuity across re-anchoring
      this.roi = roi; this.ref = prof; this.refT = t; this.last = 0;
      return this.offset / Math.max(1, shoulders.swPx);
    }
    const shift = profileShift(this.ref, rowProfile(img, this.roi), 4);
    this.last = shift;
    // Positive = chest moved up (inhale). Normalised by shoulder width so distance from camera doesn't matter.
    return (this.offset + shift) / Math.max(1, shoulders.swPx);
  }
}

function rowProfile(d, { x0, x1, y0, y1 }) {
  const out = new Float32Array(y1 - y0);
  for (let y = y0; y < y1; y++) {
    let s = 0, n = 0;
    for (let x = x0; x < x1; x += 2) {
      const i = (y * SAMPLE_W + x) * 4;
      s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      n++;
    }
    out[y - y0] = n ? s / n : 0;
  }
  return out;
}

// Sub-pixel vertical shift s such that cur(y) ≈ ref(y + s); positive when content moved up.
function profileShift(ref, cur, maxLag) {
  const n = Math.min(ref.length, cur.length);
  if (n < 2 * maxLag + 6) return 0;
  let mr = 0, mc = 0;
  for (let i = 0; i < n; i++) { mr += ref[i]; mc += cur[i]; }
  mr /= n; mc /= n;
  const scores = [];
  let best = -Infinity, bestLag = 0;
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = maxLag; i < n - maxLag; i++) s += (ref[i + lag] - mr) * (cur[i] - mc);
    scores.push(s);
    if (s > best) { best = s; bestLag = lag; }
  }
  const k = bestLag + maxLag;
  if (k > 0 && k < scores.length - 1) {
    const a = scores[k - 1], b = scores[k], c = scores[k + 1];
    const den = a - 2 * b + c;
    if (den !== 0) return bestLag + (0.5 * (a - c)) / den;
  }
  return bestLag;
}

class CameraTracker extends Emitter {
  constructor() {
    super();
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.className = 'cam-video';
    this.canvas = document.createElement('canvas');
    this.canvas.width = SAMPLE_W;
    this.canvas.height = SAMPLE_H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.ready = false;
    this.lastDetect = 0;
    this.chest = new ChestMotion();
    this.prevFace = null;
    this.loop = this.loop.bind(this);
  }

  async start() {
    if (this.ready) return;
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('Camera API unavailable'), { name: 'NoCameraAPI' });
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
    this.video.srcObject = this.stream;
    await this.video.play();
    try {
      this.models = await getModels();
    } catch (e) {
      this.stop();
      e.name = 'ModelLoadError';
      throw e;
    }
    this.bodyTracking = !!this.models.pose;
    this.chest.reset();
    this.prevFace = null;
    this.ready = true;
    this.raf = requestAnimationFrame(this.loop);
  }

  stop() {
    this.ready = false;
    cancelAnimationFrame(this.raf);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  loop() {
    if (!this.ready) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    if (now - this.lastDetect < DETECT_INTERVAL_MS || this.video.readyState < 2) return;
    this.lastDetect = now;
    let face, pose = null;
    try {
      face = this.models.face.detectForVideo(this.video, now);
      if (this.models.pose) pose = this.models.pose.detectForVideo(this.video, now);
    } catch {
      return;
    }
    this.emit(this.extract(face, pose, now));
  }

  extract(res, poseRes, t) {
    this.ctx.drawImage(this.video, 0, 0, SAMPLE_W, SAMPLE_H);
    const img = this.ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
    const f = { t, present: false, body: false };

    // ---- Body: shoulders (11, 12), wrists (15, 16) ----
    const pl = poseRes?.landmarks?.[0];
    let shouldersPx = null;
    if (pl) {
      const L = pl[11], R = pl[12];
      const ok = (p) => p && (p.visibility ?? 1) > VIS && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1;
      if (ok(L) && ok(R)) {
        f.body = true;
        f.sx = (L.x + R.x) / 2;
        f.sy = (L.y + R.y) / 2;
        f.sw = Math.hypot(L.x - R.x, L.y - R.y);
        f.chestOk = f.sy + 0.45 * f.sw < 1; // room below the shoulders for the upper chest
        shouldersPx = { lx: L.x * SAMPLE_W, rx: R.x * SAMPLE_W, y: f.sy * SAMPLE_H, swPx: f.sw * SAMPLE_W };
      }
      const wrist = (p) => (ok(p) ? { x: p.x, y: p.y } : null);
      f.wl = wrist(pl[15]);
      f.wr = wrist(pl[16]);
    }
    const chest = f.body && f.chestOk ? this.chest.update(img, t, shouldersPx) : (this.chest.reset(), null);
    if (chest != null) f.chest = chest;

    // ---- Face ----
    const lm = res.faceLandmarks?.[0];
    if (!lm) {
      this.prevFace = null;
      f.lum = luminance(meanRGB(img, 0, 0, SAMPLE_W, SAMPLE_H, 6));
      return f;
    }
    const bs = {};
    for (const c of res.faceBlendshapes?.[0]?.categories || []) bs[c.categoryName] = c.score;
    const g = (k) => bs[k] || 0;
    const avg = (a, b) => (g(a) + g(b)) / 2;

    let minX = 1, minY = 1, maxX = 0, maxY = 0;
    for (const p of lm) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    const fw = maxX - minX, fh = maxY - minY;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;

    let pitch = 0, yaw = 0, roll = 0;
    const m = res.facialTransformationMatrixes?.[0]?.data;
    if (m) {
      pitch = Math.atan2(m[6], m[10]) * RAD2DEG;
      yaw = Math.asin(Math.max(-1, Math.min(1, -m[2]))) * RAD2DEG;
      roll = Math.atan2(m[1], m[0]) * RAD2DEG;
    }

    // Facial action units (approximated from blendshapes)
    const vec = FACE_KEYS.map(g);
    const activity = vec.reduce((s, v) => s + v, 0) / vec.length;
    let fmov = 0;
    if (this.prevFace) {
      for (let i = 0; i < vec.length; i++) fmov += Math.abs(vec[i] - this.prevFace[i]);
      fmov /= vec.length;
    }
    this.prevFace = vec;

    // Skin colour for beta heart rate (forehead + both cheeks)
    const S = (v, max) => Math.round(v * max);
    const box = (x, y, half) => [S(x - half, SAMPLE_W), S(y - half, SAMPLE_H), S(x + half, SAMPLE_W), S(y + half, SAMPLE_H)];
    const regions = [
      [S(cx - 0.2 * fw, SAMPLE_W), S(minY + 0.06 * fh, SAMPLE_H), S(cx + 0.2 * fw, SAMPLE_W), S(minY + 0.2 * fh, SAMPLE_H)],
      box(lm[50].x, lm[50].y, 0.05 * fw),
      box(lm[280].x, lm[280].y, 0.05 * fw),
    ];
    let r = 0, gg = 0, b = 0, n = 0;
    for (const [x0, y0, x1, y1] of regions) {
      const s = meanRGB(img, x0, y0, x1, y1, 2);
      r += s.r * s.n; gg += s.g * s.n; b += s.b * s.n; n += s.n;
    }

    return Object.assign(f, {
      present: true,
      au4: avg('browDownLeft', 'browDownRight'),                                    // brow lowerer
      au2324: Math.max(avg('mouthPressLeft', 'mouthPressRight'), 0.7 * avg('mouthRollLower', 'mouthRollUpper')), // lip press / tighten
      jawT: g('jawForward') + 0.5 * Math.max(0, g('mouthClose') - 0.1),             // jaw thrust / clench
      jaw: g('jawOpen'),
      activity, fmov,
      pitch, yaw, roll,
      nx: lm[1].x, ny: lm[1].y, fw, cx, cy,
      lum: luminance(meanRGB(img, S(minX, SAMPLE_W), S(minY, SAMPLE_H), S(maxX, SAMPLE_W), S(maxY, SAMPLE_H), 3)),
      r: n ? r / n : null, g: n ? gg / n : null, b: n ? b / n : null,
    });
  }
}

function meanRGB(d, x0, y0, x1, y1, stride) {
  x0 = Math.max(0, x0); y0 = Math.max(0, y0);
  x1 = Math.min(SAMPLE_W, x1); y1 = Math.min(SAMPLE_H, y1);
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = y0; y < y1; y += stride) {
    for (let x = x0; x < x1; x += stride) {
      const i = (y * SAMPLE_W + x) * 4;
      r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
    }
  }
  return n ? { r: r / n, g: g / n, b: b / n, n } : { r: 0, g: 0, b: 0, n: 0 };
}
const luminance = (c) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;

// Synthetic tracker for testing without a camera: open the app with ?sim
// Each simulated session gets its own calmness (0 = restless, 1 = very calm), which sets breathing rate,
// regularity and exhale length, facial tension, sway and fidgets.
class SimTracker extends Emitter {
  constructor() { super(); this.ready = false; this.video = null; this.simulated = true; this.bodyTracking = true; }
  async start() {
    await new Promise((r) => setTimeout(r, 300));
    this.ready = true;
    const calm = (this.calm = Math.random());
    this.wakeAt = 20 + Math.random() * 25;
    const rate = 6 + (1 - calm) * 10;             // breaths/min
    const ratio = 1.0 + calm * 0.6;                 // exhale:inhale
    const cv = 0.05 + (1 - calm) * 0.3;              // breath-to-breath variability
    let breathStart = 0, breathLen = 60 / rate, amp = 1;
    let swayX = 0, swayY = 0, fidgetUntil = 0;
    const t0 = performance.now();
    this.timer = setInterval(() => {
      const t = performance.now();
      const s = (t - t0) / 1000;
      const noise = () => Math.random() - 0.5;
      if (s - breathStart >= breathLen) {
        breathStart = s;
        breathLen = Math.max(2, (60 / rate) * (1 + cv * 2 * noise()));
        amp = Math.random() < 0.04 * (1.5 - calm) ? 2.6 : 0.85 + 0.3 * Math.random(); // occasional sigh
      }
      const u = (s - breathStart) / breathLen, fi = 1 / (1 + ratio);
      const wave = amp * (u < fi ? 0.5 - 0.5 * Math.cos((Math.PI * u) / fi) : 0.5 + 0.5 * Math.cos((Math.PI * (u - fi)) / (1 - fi)));
      if (Math.random() < 0.002 * (2 - calm)) fidgetUntil = t + 900;
      const fid = t < fidgetUntil;
      // Every ~40 s (first time 20-45 s in) a big movement: an untimed disruption.
      const move = s > this.wakeAt && (s - this.wakeAt) % 40 < 1.2 ? 50 * Math.sin(Math.PI * ((s - this.wakeAt) % 40) / 1.2) : 0;
      swayX = swayX * 0.995 + noise() * 0.0006 * (2 - calm);
      swayY = swayY * 0.995 + noise() * 0.0004 * (2 - calm);
      const jitter = 0.5 + (1 - calm) * 2;
      const pulse = Math.sin(2 * Math.PI * 1.13 * s);
      const tense = (1 - calm) * 0.12;
      this.emit({
        t, present: true, body: true, chestOk: true,
        sx: 0.5 + swayX + (fid ? noise() * 0.02 : 0), sy: 0.66 + swayY - 0.0015 * wave + noise() * 0.0006, sw: 0.4,
        chest: 0.006 * wave + noise() * 0.0006,
        wl: fid ? { x: 0.35 + noise() * 0.05, y: 0.9 + noise() * 0.05 } : { x: 0.35, y: 0.95 }, wr: { x: 0.65, y: 0.95 },
        au4: 0.02 + tense * Math.random(), au2324: 0.03 + tense * Math.random(), jawT: 0.01 + tense * 0.3 * Math.random(),
        jaw: 0.03,
        activity: 0.025 + tense * 0.4, fmov: 0.004 + (1 - calm) * 0.012 * Math.random(),
        pitch: 1.5 * Math.sin(s * 0.3) + noise() * (jitter + (fid ? 6 : 0)), yaw: move + noise() * (jitter + (fid ? 6 : 0)), roll: noise() * 0.5,
        nx: 0.5 + noise() * 0.002, ny: 0.4 + 0.002 * wave + noise() * 0.001, fw: 0.22, cx: 0.5, cy: 0.38, lum: 128,
        r: 150 + 0.3 * pulse + noise() * 0.5, g: 110 + 0.6 * pulse + noise() * 0.5, b: 90 + 0.15 * pulse + noise() * 0.5,
      });
    }, 60);
  }
  stop() { clearInterval(this.timer); this.ready = false; }
}

export const createTracker = (simulated) => (simulated ? new SimTracker() : new CameraTracker());
