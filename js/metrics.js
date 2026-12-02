// Turns the stream of tracker frames into a session quality score.
// Composite: Breathing (rate + regularity from shoulder motion), Stillness (head-pose stability, movement
// energy, fidget count), Face (AU4 brow lowerer, AU23/24 lip tightening/pressing and jaw tension: intensity
// and share of time active), with nods as a
// penalty and a separate "drowsy" flag. All tuning constants live in SCORING.

export const SCORING = {
  weights: { breathing: 0.40, stillness: 0.35, face: 0.25 },
  binMs: 500,               // movement is averaged over half-second bins to cancel landmark jitter
  // Stillness
  headScale: 4,             // head-motion score = 100·e^(−speed/scale), deg/s (1 → 78, 3 → 47)
  shoulderWeight: 0.5,      // shoulder motion (% of shoulder width per s) added to head motion
  energyScale: 6,           // movement energy score = 100·e^(−energy/scale)
  fidgetHead: 12,           // deg/s burst = fidget
  fidgetShoulder: 10,       // % shoulder width per s burst = fidget
  fidgetWrist: 30,          // % shoulder width per s burst = fidget (hands)
  fidgetScale: 2,           // fidget score = 100·e^(−fidgets per minute/scale)
  // Face
  // Face: weighted AU intensity (brow lowering AU4, lip pressing AU23/24, jaw tension) plus tension episodes
  faceWeights: { au4: 0.45, au2324: 0.35, jaw: 0.20 },
  faceOffset: 0.015,        // small resting level that is not counted as tension
  faceScale: 0.06,          // intensity score = 100·e^(−(AU − offset)/scale): 0.03 → 78, 0.06 → 47, 0.10 → 24
  faceActive: { au4: 0.08, au2324: 0.10, jaw: 0.08 }, // any one at/above its level = a tension moment
  faceEpisodeWeight: 0.4,   // face score = 60% intensity + 40% share of time free of tension moments
  // Breathing
  breathMinCycles: 3,
  // Nods / drowsiness
  nodPitch: 12,             // deg of head pitch change within 1.5 s ...
  nodDrop: 0.2,             // ... while the nose drops by this share of face width
  dropShare: 0.3,           // head lowered (nose below usual by this share of face width) ...
  dropMs: 5000,             // ... for this long = a head drop
  nodPenalty: 4,
  dropPenalty: 6,
  penaltyCap: 20,
  minVisible: 0.2,          // below this share of frames with a face or body, the session is not scored
};

const clamp = (v, a = 0, b = 100) => Math.max(a, Math.min(b, v));
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const stdev = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); };

// What counts as a disruption in untimed sessions, per sensitivity level.
export const DISRUPTION = {
  // speed = head motion in deg/s that must persist for `moveBins` consecutive half-second bins
  gentle: { awayMs: 10000, speed: 45, moveBins: 2, label: 'you leave the camera view for 10 s, or make a big sustained movement' },
  normal: { awayMs: 6000, speed: 35, moveBins: 2, label: 'you leave the camera view for 6 s, or make a large movement' },
  strict: { awayMs: 4000, speed: 25, moveBins: 1, label: 'you leave the camera view for 4 s, or make a clear movement' },
};
export const DISRUPTION_REASONS = {
  face: 'Left the camera view', movement: 'Large movement', manual: 'Ended by you',
  eyes: 'Eyes opened', // older sessions only
};

export const COMPONENT_LABELS = {
  breathing: 'Breathing', stillness: 'Stillness', face: 'Face',
  // older sessions
  closure: 'Eye closure', relaxation: 'Relaxation', presence: 'Presence',
};

const headScore = (deg) => clamp(100 * Math.exp(-deg / SCORING.headScale));
const faceAU = (f) => {
  const w = SCORING.faceWeights;
  return w.au4 * f.au4 + w.au2324 * f.au2324 + w.jaw * (f.jawT || 0);
};
const faceTense = (f) => {
  const a = SCORING.faceActive;
  return f.au4 >= a.au4 || f.au2324 >= a.au2324 || (f.jawT || 0) >= a.jaw;
};
// Face score for a set of face frames: intensity of AU4 / AU23-24 / jaw tension, and how much of the
// time any of them was clearly active. Returns { score, tensePct }.
function faceScoreOf(P) {
  const S = SCORING;
  const intensity = clamp(100 * Math.exp(-Math.max(0, mean(P.map(faceAU)) - S.faceOffset) / S.faceScale));
  const tense = P.filter(faceTense).length / P.length;
  return { score: (1 - S.faceEpisodeWeight) * intensity + S.faceEpisodeWeight * 100 * (1 - tense), tensePct: Math.round(tense * 100) };
}

// Breathing rate score: 6-10 breaths/min is ideal; faster is progressively lower.
export function rateScore(r) {
  if (r == null) return null;
  if (r < 4) return 85;
  if (r < 6) return 85 + 15 * (r - 4) / 2;
  if (r <= 10) return 100;
  if (r <= 14) return 100 - 30 * (r - 10) / 4;
  if (r <= 18) return 70 - 30 * (r - 14) / 4;
  if (r <= 24) return 40 - 25 * (r - 18) / 6;
  return 12;
}
// Regularity score from breath-to-breath variability (coefficient of variation of breath length).
export const regularityScore = (cv) => (cv == null ? null : clamp(100 * (1 - (cv - 0.08) / 0.4), 10, 100));

export class SessionAnalyzer {
  constructor({ planned, beta = true }) {
    this.planned = planned;
    this.beta = beta;
    this.settleSec = Math.min(5, planned * 0.1); // ignore the first seconds while the user settles
    this.frames = [];
    this.lastFrame = null;
    this.lastSeenT = 0;
  }

  push(f, startTs) {
    const fr = { ...f, t: f.t - startTs };
    if (fr.t < 0) return;
    if (fr.present || fr.body) this.lastSeenT = fr.t;
    this.frames.push(fr);
    this.lastFrame = fr;
  }

  // Untimed mode: returns 'face' (left the camera view) | 'movement' if a disruption is happening now, else null.
  checkDisruption(nowMs, cfg, sinceMs) {
    const S = SCORING;
    if (nowMs - sinceMs >= cfg.awayMs && nowMs - Math.max(this.lastSeenT, sinceMs) >= cfg.awayMs) return 'face';
    const M = [];
    for (let i = this.frames.length - 1; i >= 0 && this.frames[i].t >= nowMs - 2000; i--) {
      const f = this.frames[i];
      if (f.t >= sinceMs && f.t <= nowMs && f.present) M.push(f);
    }
    M.reverse(); // oldest first, as bins()/headSpeeds() expect
    let run = 0;
    for (const s of headSpeeds(bins(M, S.binMs))) {
      run = s.v > cfg.speed ? run + 1 : 0;
      if (run >= (cfg.moveBins || 1)) return 'movement';
    }
    return null;
  }

  // Lightweight live status for nudges and the tracking indicator.
  live(nowMs) {
    let n = 0, pMin = Infinity, pMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i];
      if (f.t < nowMs - 4000) break;
      if (!f.present) continue;
      n++;
      pMin = Math.min(pMin, f.pitch); pMax = Math.max(pMax, f.pitch);
      yMin = Math.min(yMin, f.yaw); yMax = Math.max(yMax, f.yaw);
    }
    const lf = this.lastFrame;
    const fresh = lf && nowMs - lf.t < 1000;
    return {
      present: !!(fresh && (lf.present || lf.body)),
      framed: !!(fresh && lf.present && lf.body && lf.chestOk),
      restless: n > 20 && pMax - pMin + (yMax - yMin) > 16,
    };
  }

  finish(actualSec) {
    const S = SCORING;
    const settleMs = this.settleSec * 1000;
    const F = this.frames.filter((f) => f.t >= settleMs && f.t <= actualSec * 1000);
    if (F.length < 20) return { score: null, reason: 'Not enough camera data was captured.' };

    const P = F.filter((f) => f.present);
    const Bd = F.filter((f) => f.body);
    const facePct = P.length / F.length;
    const bodyPct = Bd.length / F.length;
    if (facePct < S.minVisible && bodyPct < S.minVisible) {
      return { score: null, reason: 'You were out of the camera view for most of the session, so it could not be scored.' };
    }
    const minutes = Math.max(0.25, (F[F.length - 1].t - F[0].t) / 60000);

    // ---- Stillness: head-pose stability, movement energy, fidgets ----
    const HB = bins(P, S.binMs);
    const hs = headSpeeds(HB);
    const headSpeed = mean(hs.map((s) => Math.min(30, s.v)));
    const SB = bodyBins(Bd, S.binMs);
    const ss = shoulderSpeeds(SB);
    const shoulderSpeed = mean(ss.map((s) => Math.min(50, s.v)));
    const ws = wristSpeeds(SB);
    const energy = headSpeed + S.shoulderWeight * shoulderSpeed;
    const burstTimes = [
      ...hs.filter((s) => s.v > S.fidgetHead).map((s) => s.t),
      ...ss.filter((s) => s.v > S.fidgetShoulder).map((s) => s.t),
      ...ws.filter((s) => s.v > S.fidgetWrist).map((s) => s.t),
    ].sort((a, b) => a - b);
    const fidgets = countBursts(burstTimes, 1000);
    const energyScore = clamp(100 * Math.exp(-energy / S.energyScale));
    const fidgetScore = clamp(100 * Math.exp(-(fidgets / minutes) / S.fidgetScale));
    const stillness = HB.length || SB.length ? 0.6 * energyScore + 0.4 * fidgetScore : null;
    const sway = SB.length > 4 ? 100 * Math.hypot(stdev(SB.map((b) => b.sx)), stdev(SB.map((b) => b.sy))) / (mean(SB.map((b) => b.sw)) || 0.3) : null;

    // ---- Face: AU4 and AU23/24 ----
    const au4 = P.length ? mean(P.map((f) => f.au4)) : null;
    const au2324 = P.length ? mean(P.map((f) => f.au2324)) : null;
    const faceRes = P.length >= 10 ? faceScoreOf(P) : null;
    const face = faceRes?.score ?? null;

    // ---- Breathing: rate and regularity ----
    const br = analyzeBreathing(F);
    let breathing = null;
    if (br) {
      const rs = rateScore(br.rate), gs = regularityScore(br.cv);
      breathing = gs == null ? rs : 0.55 * rs + 0.45 * gs;
    }

    // ---- Nods / drowsiness ----
    const { nods, drops } = detectNods(HB);
    const drowsy = nods >= 2 || drops >= 1;
    const penalty = Math.min(S.penaltyCap, S.nodPenalty * nods + S.dropPenalty * drops);

    // ---- Composite (weights renormalised over what could be measured) ----
    const parts = { breathing, stillness, face };
    let wsum = 0, total = 0;
    for (const k in parts) if (parts[k] != null) { wsum += S.weights[k]; total += S.weights[k] * parts[k]; }
    if (!wsum) return { score: null, reason: 'Not enough camera data was captured.' };
    const score = Math.round(clamp(total / wsum - penalty));
    const components = {};
    for (const k in parts) if (parts[k] != null) components[k] = Math.round(parts[k]);

    const inView = F.filter((f) => f.present && f.body && f.chestOk).length / F.length;
    return {
      score,
      components,
      drowsy,
      events: { fidgets, nods, drops, sighs: br?.sighs ?? null },
      breath: br ? {
        rate: +br.rate.toFixed(1), cv: br.cv == null ? null : +br.cv.toFixed(3), ie: br.ie == null ? null : +br.ie.toFixed(2),
        sighs: br.sighs, irregular: br.irregular, cycles: br.cycles, source: br.source,
      } : null,
      quality: {
        facePct: Math.round(facePct * 100),
        bodyPct: Math.round(bodyPct * 100),
        inViewPct: Math.round(inView * 100),
        lum: Math.round(mean(F.filter((f) => f.lum != null).map((f) => f.lum))),
        headSpeed: +headSpeed.toFixed(2),
        shoulderSpeed: SB.length ? +shoulderSpeed.toFixed(2) : null,
        sway: sway == null ? null : +sway.toFixed(2),
        au4: au4 == null ? null : +au4.toFixed(3),
        au2324: au2324 == null ? null : +au2324.toFixed(3),
        jawT: P.length ? +mean(P.map((f) => f.jawT)).toFixed(3) : null,
        faceTensePct: faceRes?.tensePct ?? null,
        penalty,
      },
      timeline: this.buildTimeline(F, actualSec, br),
      breathWave: br?.wave ?? null,
      beta: this.beta ? { hr: estimateHeartRate(P) } : null,
    };
  }

  buildTimeline(F, actualSec, br) {
    const S = SCORING;
    const bucketMs = Math.max(3000, (actualSec * 1000) / 60);
    const start = F[0].t;
    const count = Math.max(1, Math.ceil((F[F.length - 1].t - start + 1) / bucketMs));
    const out = { bucketSec: +(bucketMs / 1000).toFixed(1), startSec: +(start / 1000).toFixed(1), calm: [], breath: [], stillness: [], face: [] };
    let lastRate = br?.rate ?? 0;
    for (let i = 0; i < count; i++) {
      const a = start + i * bucketMs, b = a + bucketMs, mid = (a + b) / 2;
      const Fb = F.filter((f) => f.t >= a && f.t < b);
      const Pb = Fb.filter((f) => f.present);
      const Bb = Fb.filter((f) => f.body);
      // breathing rate from breaths whose middle falls within ±15 s of this bucket
      const near = br ? br.list.filter((c) => Math.abs(c.mid - mid) <= 15000) : [];
      const rate = near.length ? 60 / (median(near.map((c) => c.dur)) / 1000) : lastRate; // c.dur is in ms
      lastRate = rate;
      const hsp = headSpeeds(bins(Pb, S.binMs));
      const ssp = shoulderSpeeds(bodyBins(Bb, S.binMs));
      const energy = mean(hsp.map((s) => Math.min(30, s.v))) + S.shoulderWeight * mean(ssp.map((s) => Math.min(50, s.v)));
      const sti = Pb.length || Bb.length ? clamp(100 * Math.exp(-energy / S.energyScale)) : 0;
      const fc = Pb.length ? faceScoreOf(Pb).score : 0;
      const parts = [[br ? rateScore(rate) : null, S.weights.breathing], [Pb.length || Bb.length ? sti : null, S.weights.stillness], [Pb.length ? fc : null, S.weights.face]];
      let ws = 0, tot = 0;
      for (const [v, w] of parts) if (v != null) { ws += w; tot += w * v; }
      out.calm.push(Math.round(ws ? tot / ws : 0));
      out.breath.push(+rate.toFixed(1));
      out.stillness.push(Math.round(sti));
      out.face.push(Math.round(fc));
    }
    if (!br) delete out.breath;
    return out;
  }
}

// ---- breathing ----

// Picks the clearest breathing signal (shoulders preferred, then chest region, then head as a last resort),
// band-limits it, and segments individual breaths (trough → peak → trough).
export function analyzeBreathing(F) {
  const sources = [
    ['Shoulders', F.filter((f) => f.body && f.sy != null), (f) => -f.sy / (f.sw || 0.3)],
    ['Chest', F.filter((f) => f.chest != null), (f) => f.chest],
    ['Head', F.filter((f) => f.present), (f) => -f.ny / (f.fw || 0.25)],
  ];
  const fs = 10;
  const span = F[F.length - 1].t - F[0].t;
  if (span < 20000) return null;
  let best = null;
  for (const [name, pts, val] of sources) {
    if (pts.length < 40 || (pts[pts.length - 1].t - pts[0].t) < 0.5 * span) continue;
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const x = resample(pts.map((f) => f.t), pts.map(val), fs, t0, t1);
    const sig = smooth(detrend(x, fs * 10), 7);
    const { f, q } = spectralPeak(sig, fs, 0.08, 0.7, 0.01);
    // Shoulders are the primary source; another source must be clearly better to replace them.
    const bias = name === 'Shoulders' ? 1.3 : name === 'Head' ? 0.7 : 1;
    if (q > 0.04 && (!best || q * bias > best.q * best.bias)) best = { name, sig, t0, f, q, bias };
  }
  if (!best) return null;
  const cyc = segmentBreaths(best.sig, fs, best.t0);
  const wave = makeWave(best.sig, fs, best.t0);
  if (cyc.length < SCORING.breathMinCycles) {
    return { source: best.name, rate: best.f * 60, cv: null, ie: null, sighs: 0, irregular: 0, cycles: cyc.length, list: cyc, wave };
  }
  const durs = cyc.map((c) => c.dur / 1000);
  const amps = cyc.map((c) => c.amp);
  const medDur = median(durs), medAmp = median(amps);
  return {
    source: best.name,
    rate: 60 / medDur,
    cv: stdev(durs) / mean(durs),
    ie: median(cyc.filter((c) => c.inh > 0).map((c) => c.exh / c.inh)),
    sighs: amps.filter((a) => a > 2.2 * medAmp).length,
    irregular: durs.filter((d) => Math.abs(d - medDur) / medDur > 0.5).length,
    cycles: cyc.length,
    list: cyc,
    wave,
  };
}

// Compact breathing waveform for the Summary graph: rises on inhale, falls on exhale, scaled to about 15-85
// (robust to outliers), and stored at up to 2 samples/s (fewer for very long sessions) to keep records small.
function makeWave(sig, fs, t0) {
  const n = sig.length;
  if (n < 4) return null;
  const outFs = Math.min(2, 1500 / (n / fs));
  const step = fs / outFs;
  const vals = [];
  for (let i = 0; i < n; i += step) {
    const a = Math.floor(i), b = Math.min(n, Math.floor(i + step));
    let s = 0;
    for (let k = a; k < b; k++) s += sig[k];
    vals.push(s / Math.max(1, b - a));
  }
  const sorted = [...vals].sort((x, y) => x - y);
  const lo = sorted[Math.floor(sorted.length * 0.03)], hi = sorted[Math.floor(sorted.length * 0.97)];
  const span = hi - lo || 1;
  return {
    startSec: +(t0 / 1000).toFixed(2),
    fs: +outFs.toFixed(4),
    values: vals.map((v) => Math.round(clamp(15 + (70 * (v - lo)) / span))),
  };
}

function segmentBreaths(x, fs, t0) {
  const sd = Math.sqrt(mean(Array.from(x, (v) => v * v))) || 1e-9;
  const h = 0.35 * sd;
  const ext = []; // alternating {type:'peak'|'trough', i, v}
  let mode = null, cand = 0;
  for (let i = 1; i < x.length; i++) {
    if (mode !== 'up' && x[i] > x[cand] + h && (mode === null || mode === 'down')) {
      if (mode === 'down') ext.push({ type: 'trough', i: cand, v: x[cand] });
      mode = 'up'; cand = i;
    } else if (mode !== 'down' && x[i] < x[cand] - h && (mode === null || mode === 'up')) {
      if (mode === 'up') ext.push({ type: 'peak', i: cand, v: x[cand] });
      mode = 'down'; cand = i;
    }
    if (mode === 'up' && x[i] > x[cand]) cand = i;
    if (mode === 'down' && x[i] < x[cand]) cand = i;
    if (mode === null && Math.abs(x[i]) > Math.abs(x[cand])) cand = i;
  }
  const out = [];
  for (let k = 0; k + 2 < ext.length; k++) {
    const [a, p, b] = [ext[k], ext[k + 1], ext[k + 2]];
    if (a.type !== 'trough' || p.type !== 'peak' || b.type !== 'trough') continue;
    const dur = ((b.i - a.i) / fs) * 1000;
    if (dur < 1500 || dur > 20000) continue;
    out.push({
      start: t0 + (a.i / fs) * 1000, mid: t0 + (p.i / fs) * 1000, dur,
      inh: (p.i - a.i) / fs, exh: (b.i - p.i) / fs, amp: p.v - (a.v + b.v) / 2,
    });
  }
  return out;
}

// ---- movement helpers ----

function bins(P, ms) {
  const out = [];
  let cur = null;
  const fin = (c) => ({ k: c.k, t: c.k * ms, pitch: c.pitch / c.n, yaw: c.yaw / c.n, roll: c.roll / c.n, nx: c.nx / c.n, ny: c.ny / c.n, fw: c.fw / c.n });
  for (const f of P) {
    const k = Math.floor(f.t / ms);
    if (!cur || cur.k !== k) {
      if (cur) out.push(fin(cur));
      cur = { k, n: 0, pitch: 0, yaw: 0, roll: 0, nx: 0, ny: 0, fw: 0 };
    }
    cur.n++;
    cur.pitch += f.pitch; cur.yaw += f.yaw; cur.roll += f.roll;
    cur.nx += f.nx; cur.ny += f.ny; cur.fw += f.fw;
  }
  if (cur) out.push(fin(cur));
  return out;
}

function bodyBins(Bd, ms) {
  const out = [];
  let cur = null;
  const fin = (c) => ({
    k: c.k, t: c.k * ms, sx: c.sx / c.n, sy: c.sy / c.n, sw: c.sw / c.n,
    wl: c.wln ? { x: c.wlx / c.wln, y: c.wly / c.wln } : null,
    wr: c.wrn ? { x: c.wrx / c.wrn, y: c.wry / c.wrn } : null,
  });
  for (const f of Bd) {
    const k = Math.floor(f.t / ms);
    if (!cur || cur.k !== k) {
      if (cur) out.push(fin(cur));
      cur = { k, n: 0, sx: 0, sy: 0, sw: 0, wlx: 0, wly: 0, wln: 0, wrx: 0, wry: 0, wrn: 0 };
    }
    cur.n++;
    cur.sx += f.sx; cur.sy += f.sy; cur.sw += f.sw;
    if (f.wl) { cur.wlx += f.wl.x; cur.wly += f.wl.y; cur.wln++; }
    if (f.wr) { cur.wrx += f.wr.x; cur.wry += f.wr.y; cur.wrn++; }
  }
  if (cur) out.push(fin(cur));
  return out;
}

// Head motion between consecutive bins: degrees of rotation + 0.5 × (% of face width moved), per second.
function headSpeeds(B) {
  const out = [], sec = SCORING.binMs / 1000;
  for (let i = 1; i < B.length; i++) {
    const a = B[i - 1], b = B[i];
    if (b.k - a.k !== 1) continue;
    const ang = Math.hypot(b.pitch - a.pitch, b.yaw - a.yaw, b.roll - a.roll);
    const pos = (Math.hypot(b.nx - a.nx, b.ny - a.ny) / Math.max(0.05, b.fw)) * 100;
    out.push({ t: b.t, v: (ang + 0.5 * pos) / sec });
  }
  return out;
}

// Shoulder-midpoint motion in % of shoulder width per second.
function shoulderSpeeds(B) {
  const out = [], sec = SCORING.binMs / 1000;
  for (let i = 1; i < B.length; i++) {
    const a = B[i - 1], b = B[i];
    if (b.k - a.k !== 1) continue;
    out.push({ t: b.t, v: (Math.hypot(b.sx - a.sx, b.sy - a.sy) / Math.max(0.05, b.sw)) * 100 / sec });
  }
  return out;
}

function wristSpeeds(B) {
  const out = [], sec = SCORING.binMs / 1000;
  for (let i = 1; i < B.length; i++) {
    const a = B[i - 1], b = B[i];
    if (b.k - a.k !== 1) continue;
    let v = 0;
    for (const side of ['wl', 'wr']) {
      if (a[side] && b[side]) v = Math.max(v, (Math.hypot(b[side].x - a[side].x, b[side].y - a[side].y) / Math.max(0.05, b.sw)) * 100 / sec);
    }
    if (v) out.push({ t: b.t, v });
  }
  return out;
}

// Groups burst timestamps closer than `gapMs` into single fidgets.
function countBursts(times, gapMs) {
  let n = 0, last = -Infinity;
  for (const t of times) { if (t - last > gapMs) n++; last = t; }
  return n;
}

// Nod: head pitch changes ≥ nodPitch within 1.5 s while the nose drops (direction-independent of pitch sign).
// Head drop: nose stays well below its usual position for dropMs.
function detectNods(HB) {
  const S = SCORING;
  if (HB.length < 6) return { nods: 0, drops: 0 };
  let nods = 0;
  for (let i = 0; i < HB.length; i++) {
    for (let j = i + 1; j < HB.length && HB[j].t - HB[i].t <= 1500; j++) {
      const a = HB[i], b = HB[j];
      if (Math.abs(b.pitch - a.pitch) >= S.nodPitch && (b.ny - a.ny) / Math.max(0.05, a.fw) >= S.nodDrop) {
        nods++;
        const until = b.t + 4000; // skip ahead so one nod isn't counted repeatedly
        while (i < HB.length - 1 && HB[i + 1].t < until) i++;
        break;
      }
    }
  }
  const medNy = median(HB.map((b) => b.ny)), medFw = median(HB.map((b) => b.fw)) || 0.25;
  let drops = 0, runStart = null;
  for (const b of HB) {
    if ((b.ny - medNy) / medFw > S.dropShare) {
      if (runStart == null) runStart = b.t;
    } else {
      if (runStart != null && b.t - runStart >= S.dropMs) drops++;
      runStart = null;
    }
  }
  if (runStart != null && HB[HB.length - 1].t - runStart >= S.dropMs) drops++;
  return { nods, drops };
}

// ---- signal helpers ----

function resample(ts, vs, fs, t0, t1) {
  const n = Math.floor(((t1 - t0) / 1000) * fs);
  const out = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + (i * 1000) / fs;
    while (j < ts.length - 2 && ts[j + 1] < t) j++;
    const a = ts[j], b = ts[j + 1] ?? a;
    const u = b > a ? clamp((t - a) / (b - a), 0, 1) : 0;
    out[i] = vs[j] + ((vs[j + 1] ?? vs[j]) - vs[j]) * u;
  }
  return out;
}

function detrend(x, win) {
  const n = x.length, out = new Float64Array(n), h = Math.max(1, win >> 1);
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - h); k <= Math.min(n - 1, i + h); k++) { s += x[k]; c++; }
    out[i] = x[i] - s / c;
  }
  return out;
}

function smooth(x, win) {
  const n = x.length, out = new Float64Array(n), h = Math.max(1, win >> 1);
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - h); k <= Math.min(n - 1, i + h); k++) { s += x[k]; c++; }
    out[i] = s / c;
  }
  return out;
}

const sdev = (x) => {
  const m = mean(Array.from(x));
  return Math.sqrt(mean(Array.from(x, (v) => (v - m) ** 2))) || 1e-9;
};

// Peak of the Hann-windowed spectrum between fmin..fmax; q = peak share of band power.
function spectralPeak(x, fs, fmin, fmax, step) {
  const n = x.length;
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  let best = 0, bestF = 0, sum = 0;
  for (let f = fmin; f <= fmax + 1e-9; f += step) {
    const k = (2 * Math.PI * f) / fs;
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) { re += w[i] * Math.cos(k * i); im -= w[i] * Math.sin(k * i); }
    const p = re * re + im * im;
    sum += p;
    if (p > best) { best = p; bestF = f; }
  }
  return { f: bestF, q: sum ? best / sum : 0 };
}

function slidingEstimate(P, { winMs, stepMs, minFps, minSpanMs, estimate }) {
  if (P.length < 50) return null;
  const t0 = P[0].t, tEnd = P[P.length - 1].t;
  const span = tEnd - t0;
  if (span < minSpanMs) return null;
  const win = Math.min(winMs, span);
  const ests = [];
  let windows = 0;
  for (let ws = t0; ws + win <= tEnd + 1; ws += stepMs) {
    const W = P.filter((f) => f.t >= ws && f.t < ws + win);
    windows++;
    if (W.length < (win / 1000) * minFps) continue;
    const e = estimate(W, ws, ws + win);
    if (e != null) ests.push(e);
  }
  if (!windows) return null;
  return { bpm: ests.length ? Math.round(median(ests)) : null, confidence: +(ests.length / windows).toFixed(2) };
}

// Beta: remote photoplethysmography (CHROM method) from averaged forehead/cheek colour.
function estimateHeartRate(P) {
  const pts = P.filter((f) => f.r != null);
  const fs = 20;
  return slidingEstimate(pts, {
    winMs: 20000, stepMs: 5000, minFps: 8, minSpanMs: 15000,
    estimate: (W, a, b) => {
      const ts = W.map((f) => f.t);
      const ch = ['r', 'g', 'b'].map((k) => {
        const x = resample(ts, W.map((f) => f[k]), fs, a, b);
        const m = mean(Array.from(x)) || 1;
        return x.map((v) => v / m);
      });
      const [R, G, Bc] = ch;
      const X = detrend(R.map((r, i) => 3 * r - 2 * G[i]), Math.round(fs * 1.2));
      const Y = detrend(R.map((r, i) => 1.5 * r + G[i] - 1.5 * Bc[i]), Math.round(fs * 1.2));
      const alpha = sdev(X) / sdev(Y);
      const sig = X.map((x, i) => x - alpha * Y[i]);
      const { f, q } = spectralPeak(sig, fs, 0.75, 3.0, 0.02);
      return q > 0.06 ? f * 60 : null;
    },
  });
}

export function tipFor(rec) {
  if (!rec.components) return 'Sessions without the camera are logged but not scored.';
  const c = rec.components;
  const keys = Object.keys(c).filter((k) => ['breathing', 'stillness', 'face'].includes(k));
  if (!keys.length) return 'This session was scored with an earlier version of Stillpoint.';
  const weakest = keys.reduce((a, b) => (c[a] <= c[b] ? a : b));
  const b = rec.breath;
  let advice;
  if (weakest === 'breathing' && b) {
    advice = b.rate > 12
      ? `Your breathing averaged ${b.rate} breaths/min. Try slowing toward 6-10 by lengthening each exhale; the Coherent pattern can help.`
      : b.cv > 0.3
        ? 'Your breath length varied quite a lot. Let each breath settle into an easy, even rhythm without forcing it.'
        : 'Let the breath slow and even out on its own, with a soft, unhurried exhale.';
  } else {
    advice = {
      breathing: 'Sit so your shoulders and upper chest are in view so breathing can be measured, and let the breath slow naturally.',
      stillness: 'Before starting, find a supported, symmetrical posture so small adjustments and fidgets aren\'t needed.',
      face: 'Soften the space between the eyebrows, let the lips rest without pressing together, and let the jaw hang loose.',
    }[weakest];
  }
  const drowsy = rec.drowsy ? ' Signs of drowsiness were detected (nodding); try sitting more upright or practising earlier in the day.' : '';
  if (rec.score >= 85 && !rec.drowsy) return `Excellent session. Your strongest area was ${COMPONENT_LABELS[keys.reduce((a, k) => (c[a] >= c[k] ? a : k))].toLowerCase()}.`;
  return `Focus area: ${COMPONENT_LABELS[weakest].toLowerCase()}. ${advice}${drowsy}`;
}
