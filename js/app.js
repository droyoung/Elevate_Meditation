import * as store from './store.js';
import { createTracker } from './tracker.js';
import { SessionAnalyzer, tipFor, DISRUPTION, DISRUPTION_REASONS, COMPONENT_LABELS } from './metrics.js';
import * as audio from './audio.js';
import { multiLineChart, stackedBarChart, heatmap, mount } from './charts.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const LENGTHS = store.LENGTHS;
const SIMULATED = new URLSearchParams(location.search).has('sim');

const THEMES = [
  { id: 'system', name: 'System', sw: ['#eef2f3', '#12181c', '#4f8a8b'] },
  { id: 'mist', name: 'Mist', sw: ['#eef2f3', '#ffffff', '#4f8a8b'] },
  { id: 'night', name: 'Night', sw: ['#12181c', '#1a2227', '#7fbcb9'] },
  { id: 'sage', name: 'Sage', sw: ['#edf1e9', '#fbfcf8', '#5f8a66'] },
  { id: 'ocean', name: 'Ocean', sw: ['#0f1b26', '#142433', '#6fb3d9'] },
  { id: 'lavender', name: 'Lavender', sw: ['#f1eff6', '#fdfcff', '#7d6db8'] },
  { id: 'sand', name: 'Sand', sw: ['#f5f0e8', '#fffdf9', '#a87a4d'] },
  { id: 'dusk', name: 'Dusk', sw: ['#1d1719', '#261e21', '#e0a487'] },
  { id: 'midnight', name: 'Midnight', sw: ['#000000', '#0a0d0f', '#5fa8a5'] },
];
const GUIDANCE = [['voice', 'Voice'], ['bells', 'Bells'], ['silent', 'Silent']];
const AMBIENT = [['none', 'None'], ['rain', 'Rain'], ['ocean', 'Ocean'], ['brown', 'Brown noise']];
const BREATHING = {
  free: {
    name: 'Free breathing', short: 'Free', phases: [],
    desc: 'No set pattern: breathe naturally while the circle gently pulses. Best for letting Stillpoint measure your own breathing rate and rhythm as it slows.',
  },
  box: {
    name: 'Box 4-4-4-4', short: 'Box', phases: [['Breathe in', 4, 'in'], ['Hold', 4, 'hold-in'], ['Breathe out', 4, 'out'], ['Hold', 4, 'hold-out']],
    desc: 'Breathe in 4 s, hold 4 s, out 4 s, hold 4 s (about 3.75 breaths/min). Even and steadying; often used to settle stress and sharpen focus.',
  },
  478: {
    name: '4-7-8', short: '4-7-8', phases: [['Breathe in', 4, 'in'], ['Hold', 7, 'hold-in'], ['Breathe out', 8, 'out']],
    desc: 'Breathe in 4 s, hold 7 s, out 8 s (about 3 breaths/min). The long exhale encourages deep relaxation. Can feel strenuous at first; shorten the hold if needed.',
  },
  coherent: {
    name: 'Coherent 5.5', short: 'Coherent', phases: [['Breathe in', 5.5, 'in'], ['Breathe out', 5.5, 'out']],
    desc: 'Breathe in 5.5 s, out 5.5 s (about 5.5 breaths/min) with no holds. Slow, even "resonance" breathing linked with calm and higher heart-rate variability.',
  },
};
// Explicit order: object keys that look like numbers ('478') would otherwise always sort first.
const BREATHING_ORDER = ['free', 'box', '478', 'coherent'];
const MOODS = ['Tense', 'Uneasy', 'Okay', 'Calm', 'Serene'];
const COMPONENTS = [['breathing', 'Breathing'], ['stillness', 'Stillness'], ['face', 'Face']];
// Hover/tap descriptions for Results → Details (and the untimed summary tiles).
const FIELD_INFO = {
  'Duration': 'Time you meditated out of the length you chose.',
  'Total time': 'How long the untimed session ran in total, including any breaks.',
  'Undisrupted': 'Your longest stretch without a disruption in this session. This is the number graphed under Progress → Untimed.',
  'Breaks': 'How many disruptions were detected: leaving the camera view, or a large movement held long enough to count.',
  'Ended': 'Why the session ended: you ended it, or (in "End" mode) the first disruption.',
  'Breath rate': 'Breaths per minute, measured from shoulder (or upper-chest) motion. Slower is generally more settled: 6-10/min scores highest.',
  'Breath variability': 'How much breath length changed from one breath to the next (lower is steadier). Under about 15% is very regular.',
  'Exhale : inhale': 'How long your exhales were compared with your inhales. Above 1 means longer exhales, typical of relaxed breathing. Reported only.',
  'Sighs': 'Unusually deep breaths (over twice your typical depth). Sighs and sudden irregularities often mark distraction or arousal. Reported only.',
  'Breaths counted': 'How many complete breaths were detected and used for the rate and variability.',
  'Breathing from': 'Which body signal was clearest for measuring breathing: shoulders (preferred), upper chest, or head as a fallback.',
  'Head motion': 'Average head movement (rotation plus position) in degrees per second. Under about 1°/s is very still.',
  'Shoulder motion': 'Average movement of your shoulders, as a percentage of shoulder width per second. Adds to movement energy.',
  'Postural sway': 'How much your shoulders drifted from their average position over the session, as a percentage of shoulder width. Reported only.',
  'Fidgets': 'Short bursts of movement: a quick head turn, a shoulder shift, or a hand movement. Fewer fidgets raise the Stillness score.',
  'Nods': 'Quick downward head drops (a typical sign of nodding off). Each nod lowers the overall score.',
  'Head drops': 'Times your head stayed lowered well below its usual position for 5 s or more, such as slumping or dozing. Each lowers the overall score.',
  'Drowsy': 'Shown when nodding or head drops suggest you were drifting toward sleep.',
  'Brow lowering': 'Average intensity of AU4, the brow lowerer (frowning, furrowing), 0-100%. Weighs 45% of the face tension used for the Face score; even a few percent lowers it.',
  'Lip pressing': 'Average intensity of AU23/24, lip tightening and pressing, 0-100%. Weighs 35% of the face tension used for the Face score.',
  'Jaw tension': 'Signs of jaw thrust or clenching, 0-100%. Weighs 20% of the face tension used for the Face score; a softened jaw is typical of deep relaxation.',
  'Time with tension': 'Share of the session in which brow lowering, lip pressing or jaw tension was clearly active (not just a trace). Counts for 40% of the Face score.',
  'In view': 'Share of the session with your face, both shoulders and upper chest visible. Below about 70%, breathing and posture are less reliable.',
  'Light level': 'Brightness of your face on camera. "Low" or "Bright" can make tracking less accurate.',
  'Heart rate': 'Experimental estimate from tiny colour changes in your skin on camera. Not a medical measurement; needs steady light and stillness.',
};

const ICON = {
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z"/></svg>',
  infinity: '<svg viewBox="0 0 48 24"><path d="M24 12c-4-5-7-7.5-11-7.5a7.5 7.5 0 0 0 0 15c4 0 7-2.5 11-7.5s7-7.5 11-7.5a7.5 7.5 0 0 1 0 15c-4 0-7-2.5-11-7.5z"/></svg>',
};

let settings = store.getSettings();
const ui = { tab: 'session', view: 'idle', resultsTab: 'summary', historyPage: 0, detailId: null, progressTab: 'quality', range: '30', settingsTab: 'appearance' };
let tracker = null;
let trackerError = null;
let checkUnsub = null;
let run = null;
let lastResult = null;
let charts = [];

// ---------- helpers ----------
const fmtLen = (s) => (s < 60 ? `${s} sec` : `${s / 60} min`);
const fmtClock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
// Hours:minutes from minutes; any practice under a minute shows as 0:01.
const fmtHM = (min) => { const t = min > 0 ? Math.max(1, Math.round(min)) : 0; return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const DEFAULT_QUALITY_SHOW = { breathing: true, stillness: true, face: true, rate: false };
const DEFAULT_TIMELINE_SHOW = { breath: true, still: true, face: true, rate: false };
function toggleShow(e) {
  const [prefix, k] = (e.target.dataset?.show || '').split(':');
  if (!k) return false;
  const name = prefix === 'q' ? 'qualityShow' : 'timelineShow';
  const defaults = prefix === 'q' ? DEFAULT_QUALITY_SHOW : DEFAULT_TIMELINE_SHOW;
  setSetting(name, { ...defaults, ...settings[name], [k]: e.target.checked });
  return prefix;
}
const fmtDate = (iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(iso).toLocaleDateString(undefined, opts);
const fmtTime = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isPass = (s) => store.isPass(s, settings);
const startLabel = () => (settings.untimed ? 'Begin untimed session' : `Begin ${fmtLen(settings.length)} session`);
const sessionTitle = (s) => (s.untimed ? 'Untimed meditation' : `${fmtLen(s.planned)} meditation`);
const opts = (list, val) => list.map(([v, l]) => `<option value="${v}"${v === val ? ' selected' : ''}>${l}</option>`).join('');

const voiceOpts = () => ({ rate: settings.voiceRate, pitch: settings.voicePitch, volume: settings.voiceVolume, voiceURI: settings.voiceURI });
const VOICE_STYLES = [
  ['soothing', 'Soothing', 0.85, 0.9],
  ['natural', 'Natural', 1.0, 1.0],
  ['deep', 'Slow & deep', 0.75, 0.75],
  ['bright', 'Bright', 0.95, 1.2],
];
const VOICE_SAMPLE = 'Settle into a comfortable position, and let your breath find its own easy rhythm.';

function setSetting(k, v) {
  settings[k] = v;
  store.saveSettings(settings);
}

let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function clearCharts() {
  charts.forEach((ro) => ro.disconnect());
  charts = [];
}
const chart = (host, draw) => charts.push(mount(host, draw));

// ---------- theme ----------
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const id = settings.theme === 'system' ? (darkMq.matches ? 'night' : 'mist') : settings.theme;
  document.documentElement.dataset.theme = id;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  $('meta[name="theme-color"]').setAttribute('content', bg);
}
darkMq.addEventListener('change', () => settings.theme === 'system' && applyTheme());

// ---------- tabs ----------
function setTab(tab) {
  if (run && tab !== 'session') return;
  if (ui.view === 'check' && tab !== 'session') cancelCheck();
  ui.detailId = null; // selecting Progress (even when already on it) returns from a session's details to the list
  ui.tab = tab;
  $$('#nav .tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${tab}`));
  render();
}

function render() {
  clearCharts();
  hideHoverTip();
  ({ session: renderSession, progress: renderProgress, settings: renderSettings })[ui.tab]();
}

$('#nav').addEventListener('click', (e) => {
  const b = e.target.closest('.tab');
  if (b) setTab(b.dataset.tab);
});

// ---------- Session setup (shown in the Session tab when no session is running) ----------
function renderSetup(p) {
  hideHoverTip();
  const sessions = store.getSessions();
  const best = store.longestAtGoal(sessions, settings);
  const untimedRecs = sessions.filter((s) => s.untimed).sort((a, b) => b.date.localeCompare(a.date));
  const bestU = store.bestUndisrupted(sessions);
  const cfg = DISRUPTION[settings.disruptSensitivity] || DISRUPTION.normal;

  const hour = new Date().getHours();
  const greet = hour < 5 ? 'A quiet night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const info = settings.untimed
    ? `<div class="ut-stats">
         <div><span>Best</span><b>${bestU ? fmtClock(bestU) : '—'}</b></div>
         <div><span>Last</span><b>${untimedRecs[0] ? fmtClock(untimedRecs[0].undisrupted || 0) : '—'}</b></div>
         <div><span>Sessions</span><b>${untimedRecs.length}</b></div>
       </div>
       <p class="setup-note">Untimed: go as long as you can. Stillpoint ${settings.untimedOnDisrupt === 'end' ? 'ends the session' : 'logs a break and keeps going'} if ${cfg.label}.</p>`
    : `<p class="setup-note">${best ? `Longest session at your goal (${settings.threshold}+): <b>${fmtLen(best)}</b>` : `Complete a session scoring ${settings.threshold}+ to set your personal best.`}</p>`;
  const lengthOpts = [['untimed', 'Untimed'], ...LENGTHS.map((L) => [String(L), `${fmtLen(L)}${L === best ? ' · best' : ''}`])];

  p.innerHTML = `<div class="setup">
    <header class="ph"><div><h1>${greet}</h1><p class="sub">Settle in when you're ready.</p></div></header>
    <div class="setup-hero">
      <div class="idle-orb" aria-hidden="true"></div>
      ${info}
    </div>
    <div class="card opts">
      <div class="opt-grid">
        <div class="field"><label for="optGuide">Guidance</label><select id="optGuide" data-set="guidance">${opts(GUIDANCE, settings.guidance)}</select></div>
        <div class="field"><label for="optAmb">Ambient</label><select id="optAmb" data-set="ambient">${opts(AMBIENT, settings.ambient)}</select></div>
        <div class="field"><label id="brLbl">Breathing</label>
          <div class="menu" id="brMenu">
            <button type="button" class="menu-btn" id="brBtn" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="brLbl brBtn"
              data-tip="${esc(BREATHING[settings.breathing].desc)}">${BREATHING[settings.breathing].short}</button>
            <div class="menu-list" role="listbox" aria-labelledby="brLbl" hidden>
              ${BREATHING_ORDER.map((k) => [k, BREATHING[k]]).map(([k, v]) => `<button type="button" role="option" data-br="${k}" aria-selected="${k === settings.breathing}" data-tip="${esc(v.desc)}">
                <b>${v.name}</b><span>${v.phases.length ? v.phases.map(([l, d]) => `${d} ${l === 'Hold' ? 'hold' : l.endsWith('in') ? 'in' : 'out'}`).join(' · ') : 'Natural rhythm'}</span></button>`).join('')}
            </div>
          </div></div>
        <div class="field"><label for="optLen">Length</label><select id="optLen" data-len-select>${opts(lengthOpts, settings.untimed ? 'untimed' : String(settings.length))}</select></div>
      </div>
      <p class="cam-note">${ICON.shield}<span>The camera is analysed on this device. No video is ever recorded or uploaded.</span></p>
    </div>
    <button class="btn primary btn-big start" id="startBtn">${startLabel()}</button>
  </div>`;

  p.onclick = (e) => {
    if (e.target.closest('#brBtn')) { toggleMenu($('#brMenu'), $('.menu-list', p).hidden); return; }
    const br = e.target.closest('[data-br]');
    if (br) { setSetting('breathing', br.dataset.br); renderSetup(p); $('#brBtn')?.focus(); return; }
    if (e.target.closest('#startBtn')) startCheck();
  };
  p.onchange = (e) => {
    if (e.target.matches('[data-len-select]')) {
      const v = e.target.value;
      setSetting('untimed', v === 'untimed');
      if (v !== 'untimed') setSetting('length', Number(v));
      renderSetup(p);
      $('#optLen')?.focus();
      return;
    }
    const k = e.target.dataset.set;
    if (k) setSetting(k, e.target.value);
  };
}

// ---------- Session ----------
function renderSession() {
  const p = $('#panel-session');
  if (ui.view === 'check') return renderCheck(p);
  if (ui.view === 'running') return; // running view manages itself
  if (ui.view === 'results' && lastResult) return renderResults(p, lastResult, { history: false });
  ui.view = 'idle';
  renderSetup(p);
}

async function startCheck() {
  audio.unlock();
  ui.view = 'check';
  trackerError = null;
  setTab('session');
  try {
    if (!tracker) tracker = createTracker(SIMULATED);
    await tracker.start();
  } catch (e) {
    console.error(e);
    trackerError = friendlyCamError(e);
  }
  if (ui.view !== 'check') { tracker?.stop(); return; }
  if (ui.tab === 'session') renderCheck($('#panel-session'));
}

function friendlyCamError(e) {
  if (e?.name === 'NotAllowedError') return 'Camera permission was denied. Allow camera access for this app to get a quality score.';
  if (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError') return 'No camera was found on this device.';
  if (e?.name === 'NotReadableError') return 'The camera is in use by another app.';
  if (e?.name === 'NoCameraAPI') return 'This browser does not allow camera access here (it needs https or localhost).';
  if (e?.name === 'ModelLoadError') return 'The face-analysis model could not be loaded. Check your internet connection, or bundle the model for offline use.';
  return `The camera could not be started (${e?.message || e}).`;
}

function cancelCheck() {
  checkUnsub?.();
  checkUnsub = null;
  tracker?.stop();
  ui.view = 'idle';
}

function renderCheck(p) {
  const ready = tracker?.ready;
  const body = tracker?.bodyTracking !== false;
  const items = [['face', 'Face in view'], ...(body ? [['shoulders', 'Both shoulders'], ['chest', 'Upper chest']] : []), ['center', 'Centred'], ['dist', 'Distance'], ['light', 'Lighting']];
  const guide = `<svg class="frame-guide" viewBox="0 0 200 160" aria-hidden="true">
      <ellipse cx="100" cy="52" rx="25" ry="31"/>
      <path d="M20 160 C 22 118, 48 104, 74 98 C 84 108, 116 108, 126 98 C 152 104, 178 118, 180 160"/></svg>`;
  p.innerHTML = `<div class="check">
    <header class="ph"><div><h1>Get comfortable</h1><p class="sub">Sit back so your <b>face, shoulders and upper chest</b> fit the outline. Stillpoint measures breathing from your shoulders and chest. Rest your hands in your lap.</p></div></header>
    <div class="cam-box" id="camBox">
      ${trackerError ? `<div class="cam-msg">${esc(trackerError)}</div>`
        : !ready ? '<div class="cam-msg"><div class="spinner"></div>Starting camera and face and body tracking…</div>'
        : `${tracker.simulated ? '<div class="cam-msg">Simulated camera (test mode)</div>' : ''}${guide}<div class="frame-hint" id="frameHint">Finding you…</div>`}
    </div>
    <ul class="checks" id="checks">${items.map(([k, l]) => `<li data-k="${k}">${l}</li>`).join('')}</ul>
    ${ready && !body ? '<p class="sub" style="font-size:.8rem">Body tracking could not load, so breathing will be estimated from head motion (less accurate).</p>' : ''}
    <div class="check-actions">
      <button class="btn ghost" id="cancelBtn">Cancel</button>
      ${trackerError ? `<button class="btn" id="retryBtn">Retry camera</button>${settings.untimed
          ? '<button class="btn primary" disabled title="Untimed sessions need the camera to detect disruptions">Untimed needs the camera</button>'
          : '<button class="btn primary" id="noCamBtn">Start without score</button>'}`
        : `<button class="btn primary" id="beginBtn"${ready ? '' : ' disabled'}>${settings.untimed ? 'Begin untimed' : `Begin ${fmtLen(settings.length)}`}</button>`}
    </div>
  </div>`;

  $('#cancelBtn').onclick = () => { cancelCheck(); renderSession(); };
  $('#retryBtn')?.addEventListener('click', startCheck);
  $('#noCamBtn')?.addEventListener('click', () => beginSession(false));
  $('#beginBtn')?.addEventListener('click', () => beginSession(true));

  if (!ready || trackerError) return;
  const box = $('#camBox');
  if (tracker.video) box.prepend(tracker.video);
  const history = Object.fromEntries(items.map(([k]) => [k, []]));
  const hint = $('#frameHint');
  const shown = performance.now();
  let prompted = false;
  checkUnsub?.();
  checkUnsub = tracker.onFrame((f) => {
    const res = {
      face: f.present,
      ...(body ? { shoulders: !!f.body, chest: !!(f.body && f.chestOk) } : {}),
      center: f.present && Math.abs(f.cx - 0.5) < 0.2 && (!f.body || Math.abs(f.sx - 0.5) < 0.2),
      dist: f.present && f.fw > 0.08 && f.fw < (body ? 0.4 : 0.7),
      light: f.lum > 55 && f.lum < 215,
    };
    const ok = {};
    let all = true;
    for (const k in res) {
      const h = history[k];
      h.push(res[k]);
      if (h.length > 10) h.shift();
      ok[k] = h.filter(Boolean).length >= 7;
      all &&= ok[k];
      $(`#checks [data-k="${k}"]`)?.classList.toggle('ok', ok[k]);
    }
    box.classList.toggle('ok', all);
    if (hint) {
      hint.textContent = !ok.face ? 'Move so your face is in view'
        : body && !ok.shoulders ? 'Sit back so both shoulders are in view'
        : body && !ok.chest ? 'Sit back a little, or tilt the camera down, so your upper chest shows'
        : f.present && f.fw >= (body ? 0.4 : 0.7) ? 'Move back a little'
        : f.present && f.fw <= 0.08 ? 'Move a little closer'
        : !ok.center ? 'Move toward the middle of the frame'
        : !ok.light ? 'Find softer, even light on your face'
        : 'Well framed. Settle in when you are ready.';
    }
    // One gentle spoken reminder if shoulders/chest are still out of view after a few seconds.
    if (!prompted && body && performance.now() - shown > 5000 && ok.face && !(ok.shoulders && ok.chest)) {
      prompted = true;
      if (settings.guidance === 'voice') audio.speak('Please sit back so your face, shoulders and upper chest are in view of the camera.', voiceOpts());
    }
  });
}

const UNTIMED_CAP = 2 * 3600; // safety cap for untimed sessions (seconds)
const UNTIMED_SETTLE = 8;     // seconds to settle before disruptions count
const UNTIMED_RESETTLE = 5;   // grace after a disruption in "keep going" mode

function buildCues(planned, untimed = false) {
  const cues = [{ at: 0.6, text: untimed
    ? 'Settle into a comfortable, upright position. Stay as still and undisturbed as you can, for as long as feels right.'
    : 'Settle into a comfortable, upright position, and let your breath find its own easy rhythm.' }];
  const pool = [
    'Notice the weight of your body, supported beneath you.',
    'If your mind has wandered, that is perfectly fine. Simply return to the breath.',
    'Soften your forehead, your jaw, and your shoulders.',
    'Let each exhale be a little longer, a little slower.',
    'Rest in the stillness between breaths.',
  ];
  if (untimed) {
    let k = 0;
    for (let t = 180; t < planned; t += 180) cues.push({ at: t, text: pool[k++ % pool.length] });
    return cues;
  }
  if (planned >= 120) cues.push({ at: planned / 2, text: 'You are halfway. Gently come back to the breath.' });
  if (planned >= 300) {
    let k = 0;
    for (let t = 150; t < planned - 60; t += 150) {
      if (Math.abs(t - planned / 2) > 40) cues.push({ at: t, text: pool[k++ % pool.length] });
    }
  }
  return cues.sort((a, b) => a.at - b.at);
}

async function requestWake() {
  try { run.wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
}

function beginSession(useCamera) {
  checkUnsub?.();
  checkUnsub = null;
  if (!useCamera) tracker?.stop();
  const untimed = settings.untimed && useCamera;
  const planned = untimed ? null : settings.length;
  const cap = untimed ? UNTIMED_CAP : planned;
  run = {
    planned, cap, untimed, useCamera, ended: false,
    start: performance.now(),
    analyzer: useCamera ? new SessionAnalyzer({ planned: cap, beta: settings.betaMetrics }) : null,
    pattern: BREATHING[settings.breathing],
    cues: buildCues(cap, untimed), cueIdx: 0, lastNudge: -1e9,
    // untimed state
    segStart: 0, graceUntil: UNTIMED_SETTLE, longest: 0, disruptions: [], stretches: [], endReason: null,
    best: untimed ? store.bestUndisrupted(store.getSessions()) : null,
    disruptCfg: DISRUPTION[settings.disruptSensitivity] || DISRUPTION.normal,
  };
  ui.view = 'running';
  $('#app').classList.add('immersive');
  renderRunning($('#panel-session'));
  if (useCamera) run.unsub = tracker.onFrame((f) => run?.analyzer?.push(f, run.start));
  requestWake();
  audio.startAmbient(settings.ambient, settings.ambientVolume);
  if (settings.guidance !== 'silent') audio.bell();
  run.interval = setInterval(logicTick, 250);
  run.raf = requestAnimationFrame(visualTick);
}

function renderRunning(p) {
  const C = 2 * Math.PI * 96;
  p.innerHTML = `<div class="run">
    <div class="run-top"><span class="track-dot" id="trackDot" title="Face tracking"></span><span>${run.untimed ? 'Untimed meditation' : `${fmtLen(run.planned)} meditation`}${run.useCamera ? '' : ' · no camera'}</span><span class="frame-note" id="frameNote"></span></div>
    <div class="pacer-wrap">
      <svg viewBox="0 0 200 200" aria-hidden="true"><circle class="ring-track" cx="100" cy="100" r="96"/><circle class="ring-prog" id="ringProg" cx="100" cy="100" r="96" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg>
      <div class="pacer" id="pacer"></div>
      <div class="pacer-label" id="pacerLabel"></div>
    </div>
    <div class="run-mid"><div class="run-time" id="runTime" aria-live="off">${fmtClock(run.untimed ? 0 : run.planned)}</div>
      ${run.untimed ? `<div class="run-sub" id="runSub">${run.best ? `Best ${fmtClock(run.best)}` : 'Your first untimed session'}</div>` : ''}</div>
    <button class="btn ghost" id="endBtn">End session</button>
    ${run.useCamera && settings.showCamera && tracker?.video ? '<div class="cam-thumb" id="camThumb"></div>' : ''}
  </div>`;
  if ($('#camThumb')) $('#camThumb').append(tracker.video);
  $('#endBtn').onclick = () => finishSession(false);
}

function pacerState(el) {
  const ph = run.pattern.phases;
  if (!ph.length) return { scale: 0.86 + 0.06 * Math.sin((el / 10) * 2 * Math.PI), label: el < 8 ? 'Settle in' : '' };
  const cycle = ph.reduce((s, x) => s + x[1], 0);
  let t = el % cycle;
  for (const [label, dur, kind] of ph) {
    if (t < dur) {
      const u = t / dur;
      const ease = 0.5 - 0.5 * Math.cos(Math.PI * u);
      const scale = kind === 'in' ? 0.6 + 0.4 * ease : kind === 'out' ? 1 - 0.4 * ease : kind === 'hold-in' ? 1 : 0.6;
      return { scale, label };
    }
    t -= dur;
  }
  return { scale: 0.6, label: '' };
}

function visualTick() {
  if (!run || run.ended) return;
  const el = (performance.now() - run.start) / 1000;
  const { scale, label } = pacerState(el);
  const pacer = $('#pacer');
  if (pacer) pacer.style.transform = `scale(${scale.toFixed(3)})`;
  const lbl = $('#pacerLabel');
  if (lbl && lbl.textContent !== label) lbl.textContent = label;
  run.raf = requestAnimationFrame(visualTick);
}

function logicTick() {
  if (!run || run.ended) return;
  const el = (performance.now() - run.start) / 1000;
  const C = 2 * Math.PI * 96;
  const rt = $('#runTime');
  if (run.untimed) {
    // Count up the current undisrupted stretch; the ring fills toward your personal best.
    const cur = el - run.segStart;
    const frac = run.best ? Math.min(1, cur / run.best) : (cur % 300) / 300;
    $('#ringProg')?.setAttribute('stroke-dashoffset', String(C * (1 - frac)));
    if (rt) rt.textContent = fmtClock(cur);
    const sub = $('#runSub');
    if (sub) {
      const parts = [run.best ? (cur > run.best ? 'New personal best' : `Best ${fmtClock(run.best)}`) : 'Your first untimed session'];
      if (run.disruptions.length) parts.push(`Longest today ${fmtClock(Math.max(run.longest, cur))}`, `Breaks ${run.disruptions.length}`);
      sub.textContent = parts.join(' · ');
    }
  } else {
    $('#ringProg')?.setAttribute('stroke-dashoffset', String(C * (1 - Math.min(1, el / run.planned))));
    if (rt) rt.textContent = fmtClock(Math.max(0, Math.ceil(run.planned - el)));
  }

  while (run.cueIdx < run.cues.length && el >= run.cues[run.cueIdx].at) {
    if (settings.guidance === 'voice') audio.speak(run.cues[run.cueIdx].text, voiceOpts());
    run.cueIdx++;
  }
  if (run.analyzer) {
    const live = run.analyzer.live(el * 1000);
    $('#trackDot')?.classList.toggle('on', live.present);
    const note = $('#frameNote');
    if (note) note.textContent = tracker?.bodyTracking && live.present && !live.framed && el > 3 ? '· shoulders or chest out of view' : '';
    if (!run.untimed && settings.nudge && el > run.analyzer.settleSec + 5 && el - run.lastNudge > 45 && live.restless) {
      run.lastNudge = el;
      audio.chime();
    }
    if (run.untimed && el >= run.graceUntil) {
      const reason = run.analyzer.checkDisruption(el * 1000, run.disruptCfg, run.graceUntil * 1000);
      if (reason) { onDisruption(reason, el); if (!run || run.ended) return; }
    }
  }
  if (el >= run.cap) finishSession(true);
}

// Untimed: a disruption ends the current undisrupted stretch.
function onDisruption(reason, el) {
  // Detection needs the condition to persist; date the disruption back to when it began.
  const lag = { face: run.disruptCfg.awayMs, movement: 500 * (run.disruptCfg.moveBins || 1) }[reason] / 1000;
  const end = Math.max(run.segStart, el - lag);
  const stretch = end - run.segStart;
  run.disruptions.push({ t: Math.round(end), reason, stretch: Math.round(stretch) });
  run.stretches.push({ start: Math.round(run.segStart), len: Math.round(stretch), end: reason });
  run.longest = Math.max(run.longest, stretch);
  if (settings.untimedOnDisrupt === 'end') {
    run.endReason = reason;
    finishSession(true);
  } else {
    audio.chime();
    if (settings.guidance === 'voice') audio.speak('Gently settle again.', voiceOpts());
    run.segStart = el;
    run.graceUntil = el + UNTIMED_RESETTLE;
  }
}

function finishSession(completed) {
  if (!run || run.ended) return;
  run.ended = true;
  clearInterval(run.interval);
  cancelAnimationFrame(run.raf);
  run.unsub?.();
  run.wake?.release?.().catch(() => {});
  const actual = Math.min(run.cap, (performance.now() - run.start) / 1000);
  if (run.untimed && !run.endReason) {
    // Ended by the user (or the safety cap): the stretch in progress counts.
    run.endReason = 'manual';
    run.longest = Math.max(run.longest, actual - run.segStart);
    run.stretches.push({ start: Math.round(run.segStart), len: Math.round(actual - run.segStart), end: 'manual' });
  }
  audio.stopAmbient();
  audio.stopSpeech();
  if (settings.guidance !== 'silent') audio.bell();
  if (settings.guidance === 'voice' && completed) {
    setTimeout(() => audio.speak('Gently bring your awareness back to the room, in your own time.', voiceOpts()), 1200);
  }
  tracker?.stop();

  const summary = run.analyzer ? run.analyzer.finish(actual) : null;
  const rec = {
    id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    date: new Date().toISOString(),
    mode: 'meditation',
    planned: run.untimed ? Math.round(actual) : run.planned,
    actual: Math.round(actual),
    completed: run.untimed ? true : completed,
    ...(run.untimed ? {
      untimed: true,
      undisrupted: Math.round(run.longest),
      disruptions: run.disruptions,
      stretches: run.stretches.filter((s) => s.len > 0), // each undisrupted stretch: start (s), length (s), what ended it
      endReason: run.endReason,
      disruptSensitivity: settings.disruptSensitivity,
    } : {}),
    breathing: settings.breathing,
    guidance: settings.guidance,
    camera: run.useCamera,
    score: summary?.score ?? null,
    components: summary?.components ?? null,
    events: summary?.events ?? null,
    drowsy: summary?.drowsy ?? false,
    breath: summary?.breath ?? null,
    breathWave: summary?.breathWave ?? null,
    quality: summary?.quality ?? null,
    timeline: summary?.timeline ?? null,
    beta: summary?.beta ?? null,
    note: summary?.reason ?? '',
    mood: null,
  };
  run = null;
  $('#app').classList.remove('immersive');
  if (actual < 5) {
    toast('Sessions shorter than 5 seconds are not saved.');
    ui.view = 'idle';
  } else if (rec.untimed) {
    const before = store.bestUndisrupted(store.getSessions());
    store.addSession(rec);
    if (rec.undisrupted > 0 && (!before || rec.undisrupted > before)) {
      setTimeout(() => toast(`New personal best: ${fmtClock(rec.undisrupted)} undisrupted`), 600);
    }
    lastResult = rec;
    ui.view = 'results';
    ui.resultsTab = 'summary';
  } else {
    const before = store.longestAtGoal(store.getSessions(), settings);
    store.addSession(rec);
    const after = store.longestAtGoal(store.getSessions(), settings);
    if (after && after !== before) setTimeout(() => toast(`New personal best at goal: ${fmtLen(after)}`), 600);
    lastResult = rec;
    ui.view = 'results';
    ui.resultsTab = 'summary';
  }
  setTab('session');
}

// ---------- Results (shared by Session and History) ----------
function scoreRing(score) {
  const C = 2 * Math.PI * 44;
  const v = score ?? 0;
  return `<div class="score-ring" role="img" aria-label="Quality score ${score ?? 'not available'}">
    <svg viewBox="0 0 100 100"><circle class="ring-track" cx="50" cy="50" r="44" stroke-width="7"/>
    <circle class="ring-prog" cx="50" cy="50" r="44" stroke-width="7" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - v / 100)}"/></svg>
    <div class="num">${score ?? '—'}</div></div>`;
}

function renderResults(c, rec, { history }) {
  if (ui.resultsTab !== 'details') ui.resultsTab = 'summary';
  const pass = isPass(rec);
  let badge, title;
  if (rec.untimed) {
    const others = store.getSessions().filter((s) => s.id !== rec.id && new Date(s.date) < new Date(rec.date));
    const prevBest = store.bestUndisrupted(others);
    badge = rec.undisrupted > 0 && (!prevBest || rec.undisrupted > prevBest)
      ? `<span class="badge pass">${ICON.check}Personal best</span>`
      : `<span class="badge">${DISRUPTION_REASONS[rec.endReason] ?? 'Untimed'}</span>`;
    title = `${fmtClock(rec.undisrupted)} undisrupted`;
  } else {
    badge = rec.score == null ? '<span class="badge">Not scored</span>'
      : !rec.completed ? '<span class="badge below">Ended early</span>'
      : pass ? `<span class="badge pass">${ICON.check}Goal met</span>`
      : `<span class="badge below">Below goal of ${settings.threshold}</span>`;
    title = sessionTitle(rec);
  }
  const meta = `${rec.untimed ? 'Untimed · ' : ''}${fmtDate(rec.date)}, ${fmtTime(rec.date)} · ${BREATHING[rec.breathing]?.name ?? ''}${rec.completed ? '' : ` · ${fmtClock(rec.actual)} done`}`;
  c.innerHTML = `<div class="results">
    <div class="res-head">${scoreRing(rec.score)}
      <div class="res-meta"><div class="badges">${badge}${rec.drowsy
        ? `<span class="badge below" tabindex="0" data-tip="${esc(FIELD_INFO.Drowsy)}">Drowsy</span>` : ''}</div><h2>${title}</h2><p class="sub">${meta}</p></div></div>
    <div class="seg" role="tablist">${[['summary', 'Summary'], ['details', 'Details']]
      .map(([k, l]) => `<button role="tab" data-rt="${k}" class="${ui.resultsTab === k ? 'on' : ''}" aria-selected="${ui.resultsTab === k}">${l}</button>`).join('')}</div>
    <div class="card res-body" id="resBody"></div>
    <div class="res-foot">
      <div class="mood"><span>How do you feel?</span><div class="mood-row">${MOODS.map((m, i) => `<button data-mood="${i + 1}" class="${rec.mood === i + 1 ? 'sel' : ''}" aria-pressed="${rec.mood === i + 1}">${m}</button>`).join('')}</div></div>
      <div class="res-actions">${history
        ? '<button class="btn danger" data-act="delete">Delete</button><button class="btn primary" data-act="close">Back</button>'
        : '<button class="btn ghost" data-act="again">Again</button><button class="btn primary" data-act="done">Done</button>'}</div>
    </div>
  </div>`;
  renderResBody($('#resBody', c), rec);

  c.onclick = (e) => {
    const rt = e.target.closest('[data-rt]');
    if (rt) {
      ui.resultsTab = rt.dataset.rt;
      $$('[data-rt]', c).forEach((b) => { b.classList.toggle('on', b === rt); b.setAttribute('aria-selected', String(b === rt)); });
      clearCharts();
      renderResBody($('#resBody', c), rec);
      return;
    }
    const md = e.target.closest('[data-mood]');
    if (md) {
      rec.mood = Number(md.dataset.mood);
      store.updateSession(rec.id, { mood: rec.mood });
      $$('[data-mood]', c).forEach((b) => { const on = b === md; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on)); });
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'done') { ui.view = 'idle'; lastResult = null; renderSession(); }
    if (act === 'again') startCheck();
    if (act === 'close') { ui.detailId = null; renderProgress(); }
    if (act === 'delete' && confirm('Delete this session permanently? This cannot be undone.')) {
      store.deleteSession(rec.id);
      if (lastResult?.id === rec.id) lastResult = null;
      ui.detailId = null;
      if (ui.tab === 'progress') renderProgress(); else { ui.view = 'idle'; renderSession(); }
      toast('Session deleted');
    }
  };
}

function renderResBody(body, rec) {
  if (ui.resultsTab === 'summary') {
    const tile = (l, v) => `<div tabindex="0" data-tip="${esc(FIELD_INFO[l])}"><span>${l}</span><b>${v}</b></div>`;
    const ut = rec.untimed ? `<div class="ut-result">
        ${tile('Undisrupted', fmtClock(rec.undisrupted || 0))}
        ${tile('Total time', fmtClock(rec.actual))}
        ${tile('Breaks', rec.disruptions?.length ?? 0)}
        ${tile('Ended', DISRUPTION_REASONS[rec.endReason] ?? '—')}
      </div>` : '';
    if (!rec.components) {
      body.innerHTML = `${ut}<p class="sub">${esc(rec.note || 'This session ran without the camera, so it was logged without a quality score.')}</p>`;
      return;
    }
    const order = ['breathing', 'stillness', 'face'];
    const keys = Object.keys(rec.components).sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9));
    const b = rec.breath;
    const breathLine = b ? `<p class="breath-line">${b.rate} breaths/min${b.cv != null ? ` · variability ${Math.round(b.cv * 100)}%` : ''}${b.ie != null ? ` · exhale ${b.ie}× inhale` : ''}${b.sighs ? ` · ${b.sighs} sigh${b.sighs > 1 ? 's' : ''}` : ''}</p>`
      : rec.components.breathing == null && rec.quality?.bodyPct != null ? '<p class="breath-line">Breathing could not be measured: keep your shoulders and upper chest in view.</p>' : '';

    // One graph: breath waveform (rises on inhale, falls on exhale) with Stillness and Face (0-100) over time.
    const tl = rec.timeline || {};
    const at = (i) => (tl.startSec ?? 0) + (i + 0.5) * (tl.bucketSec ?? 1);
    const wave = rec.breathWave;
    const show = { ...DEFAULT_TIMELINE_SHOW, ...settings.timelineShow };
    const avail = {
      breath: wave && { key: 'breath', label: 'Breath', cls: 's-breath', width: 1.6, points: wave.values.map((y, i) => ({ x: wave.startSec + i / wave.fs, y })) },
      still: tl.stillness && { key: 'still', label: 'Stillness', cls: 's-still', width: 2.4, points: tl.stillness.map((y, i) => ({ x: at(i), y })) },
      face: tl.face && { key: 'face', label: 'Face', cls: 's-face', width: 2.4, points: tl.face.map((y, i) => ({ x: at(i), y })) },
      // (a few early test sessions stored this as 0 because of a units bug; those have no usable rate line)
      rate: tl.breath?.some((y) => y >= 1) && { key: 'rate', label: 'Breath rate', cls: 's-rate', width: 1.8, points: tl.breath.map((y, i) => ({ x: at(i), y })) },
    };
    const toggles = [['breath', 'Breath', 's-breath'], ['still', 'Stillness', 's-still'], ['face', 'Face', 's-face'], ['rate', 'Breath rate', 's-rate']]
      .filter(([k]) => avail[k] && avail[k].points.length > 1);
    const series = ['breath', 'still', 'face'].filter((k) => show[k] && avail[k]?.points.length > 1).map((k) => avail[k]);
    const showRate = show.rate && avail.rate?.points.length > 1;
    const xMax = Math.max(rec.actual, ...Object.values(avail).filter(Boolean).map((s) => s.points[s.points.length - 1].x));

    body.innerHTML = `${ut}<div class="comp-row">${keys.map((k) =>
      `<div class="comp-mini"><span>${COMPONENT_LABELS[k] || k}</span><b>${rec.components[k]}</b><div class="meter"><i style="width:${rec.components[k]}%"></i></div></div>`).join('')}</div>
      ${breathLine}
      <div class="chart-head sum-head"><span class="chart-title">Session timeline</span>${toggles.length ? seriesToggles('t', toggles, show) : ''}</div>
      <div class="chart-host sum-chart" id="sumChart"></div>
      ${showRate ? '<div class="chart-host rate-strip" id="sumRate"></div>' : ''}
      <div class="tip">${esc(tipFor(rec))}</div>`;
    chart($('#sumChart', body), (h) => multiLineChart(h, {
      series, xMin: 0, xMax,
      label: 'Session timeline: breathing waveform, stillness and face',
      empty: toggles.length ? 'Tick a signal above to show it.' : 'No camera timeline for this session.',
      xLabel: (x) => fmtClock(x),
      tip: (x, v, n) => [
        `<b>${fmtClock(x)}</b>`,
        v.breath != null ? `Breath: ${n.breath.next > n.breath.prev ? 'inhaling ↑' : n.breath.next < n.breath.prev ? 'exhaling ↓' : 'pause'}` : '',
        v.still != null ? `Stillness: ${v.still}` : '',
        v.face != null ? `Face: ${v.face}` : '',
      ].filter(Boolean).join('<br>'),
    }));
    if (showRate) {
      chart($('#sumRate', body), (h) => multiLineChart(h, {
        series: [avail.rate], xMin: 0, xMax, yMax: 30, ticks: [0, 15, 30], title: 'Breath rate (breaths/min)',
        label: 'Breath rate through the session', tip: (x, v) => (v.rate != null ? `<b>${v.rate}/min</b> · ${fmtClock(x)}` : ''),
      }));
    }
    body.onchange = (e) => { if (toggleShow(e) === 't') { clearCharts(); renderResBody(body, rec); } };
  } else {
    const ev = rec.events || {};
    const q = rec.quality || {};
    const b = rec.breath || {};
    const hr = rec.beta?.hr;
    const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
    const stat = (l, v, beta = false) =>
      `<div class="stat" tabindex="0" data-tip="${esc(FIELD_INFO[l] || '')}"><span>${l}${beta ? '<em class="beta">β</em>' : ''}</span><b>${v ?? '—'}</b></div>`;
    const session = [
      rec.untimed ? stat('Total time', fmtClock(rec.actual)) : stat('Duration', `${fmtClock(rec.actual)} / ${fmtClock(rec.planned)}`),
      ...(rec.untimed ? [stat('Undisrupted', fmtClock(rec.undisrupted || 0)), stat('Breaks', rec.disruptions?.length ?? 0), stat('Ended', DISRUPTION_REASONS[rec.endReason] ?? '—')] : []),
    ];
    const isNew = q.headSpeed != null || rec.breath !== undefined;
    const groups = !rec.components ? { session } : isNew ? {
      breathing: [
        stat('Breath rate', b.rate != null ? `${b.rate}/min` : null), stat('Breath variability', pct(b.cv)),
        stat('Exhale : inhale', b.ie != null ? `${b.ie}×` : null), stat('Sighs', b.sighs),
        stat('Breaths counted', b.cycles), stat('Breathing from', b.source),
      ],
      stillness: [
        stat('Head motion', q.headSpeed != null ? `${q.headSpeed}°/s` : null), stat('Shoulder motion', q.shoulderSpeed != null ? `${q.shoulderSpeed}%/s` : null),
        stat('Postural sway', q.sway != null ? `${q.sway}%` : null), stat('Fidgets', ev.fidgets),
        stat('Nods', ev.nods), stat('Head drops', ev.drops), stat('Drowsy', rec.drowsy ? 'Yes' : 'No'),
      ],
      face: [
        stat('Brow lowering', pct(q.au4)), stat('Lip pressing', pct(q.au2324)),
        stat('Jaw tension', pct(q.jawT)), stat('Time with tension', q.faceTensePct != null ? `${q.faceTensePct}%` : null),
      ],
      session: [
        ...session, stat('In view', q.inViewPct != null ? `${q.inViewPct}%` : null),
        stat('Light level', q.lum != null ? (q.lum < 55 ? 'Low' : q.lum > 215 ? 'Bright' : 'Good') : null),
        stat('Heart rate', hr?.bpm ? `${hr.bpm} bpm` : null, true),
      ],
    } : {
      // Sessions recorded with the earlier scoring model (eye analysis removed from reports)
      session: [...session, stat('Head motion', q.meanSpeed != null ? `${q.meanSpeed}°/s` : null), stat('Light level', q.lum != null ? (q.lum < 55 ? 'Low' : q.lum > 215 ? 'Bright' : 'Good') : null)],
    };
    const names = { breathing: 'Breathing', stillness: 'Stillness', face: 'Face', session: 'Session' };
    body.innerHTML = `<p class="sub hint-line">Hover over or tap a field to see what it means.</p>
      ${Object.entries(groups).map(([k, items]) => `<section class="detail-group"><h3>${names[k]}</h3><div class="stat-grid">${items.join('')}</div></section>`).join('')}
      ${hr ? '<p class="sub" style="margin-top:10px;font-size:.78rem">β: experimental camera estimate, not a medical measurement.</p>' : ''}`;
  }
  body.classList.toggle('scroll', ui.resultsTab === 'details');
}

// ---------- History (a tab inside Progress) ----------
function renderHistoryList(card) {
  const sessions = store.getSessions().slice().sort((a, b) => b.date.localeCompare(a.date));
  card.innerHTML = `<div class="chart-head"><span class="chart-title">All sessions</span><span class="sub">${sessions.length} session${sessions.length === 1 ? '' : 's'} · select one for details</span></div>
    <div class="hist-list" id="histList"></div><div class="pager" id="pager"></div>`;
  const list = $('#histList', card);
  if (!sessions.length) {
    list.innerHTML = '<div class="empty"><div><h2>No sessions yet</h2><p class="sub">Your completed sessions will appear here.</p></div></div>';
    return;
  }
  const rowH = window.innerHeight <= 700 ? 52 : 58;
  const per = Math.max(3, Math.floor((list.clientHeight + 8) / (rowH + 8)));
  const pages = Math.ceil(sessions.length / per);
  ui.historyPage = Math.min(ui.historyPage, pages - 1);
  const slice = sessions.slice(ui.historyPage * per, ui.historyPage * per + per);
  list.innerHTML = slice.map((s) => `<button class="hist-row" data-id="${s.id}">
      <div><b>${fmtDate(s.date)}</b><span>${fmtTime(s.date)}</span></div>
      <div><b>${sessionTitle(s)}</b><span>${s.untimed ? `${fmtClock(s.undisrupted || 0)} undisrupted · ` : ''}${BREATHING[s.breathing]?.name ?? ''}${s.completed ? '' : ' · ended early'}${s.mood ? ` · ${MOODS[s.mood - 1]}` : ''}</span></div>
      <div class="score-chip${isPass(s) ? ' pass' : ''}" aria-label="Score ${s.score ?? 'none'}">${s.score ?? '—'}</div>
    </button>`).join('');
  $('#pager', card).innerHTML = pages > 1
    ? `<button class="btn" data-pg="-1"${ui.historyPage === 0 ? ' disabled' : ''}>Newer</button><span>Page ${ui.historyPage + 1} of ${pages}</span><button class="btn" data-pg="1"${ui.historyPage >= pages - 1 ? ' disabled' : ''}>Older</button>`
    : '';
}

// ---------- Progress ----------
function renderProgress() {
  const p = $('#panel-progress');
  clearCharts();
  // A session opened from the History tab takes over the panel until "Back".
  if (ui.detailId) {
    const rec = store.getSessions().find((s) => s.id === ui.detailId);
    if (rec) {
      p.innerHTML = '<div class="detail" id="detail"></div>';
      p.onclick = null;
      p.onchange = null;
      return renderResults($('#detail', p), rec, { history: true });
    }
    ui.detailId = null;
  }
  const all = store.getSessions().slice().sort((a, b) => a.date.localeCompare(b.date));
  const bestLen = store.longestAtGoal(all, settings);
  const scored = all.filter((s) => s.score != null);
  const best = scored.length ? Math.max(...scored.map((s) => s.score)) : null;
  const minutes = Math.round(all.reduce((t, s) => t + s.actual, 0) / 60);
  const tabs = [['quality', 'Quality'], ['calendar', 'Calendar'], ['history', 'History']];
  if (!tabs.some(([k]) => k === ui.progressTab)) ui.progressTab = 'quality';
  const ranges = [['7', '7d'], ['30', '30d'], ['90', '90d'], ['all', 'All']];

  p.innerHTML = `<header class="ph"><h1>Progress</h1>${bestLen ? `<span class="sub">Best at goal · ${fmtLen(bestLen)}</span>` : ''}</header>
    <div class="tiles">
      <div class="tile"><span>Total sessions</span><b>${all.length}</b></div>
      <div class="tile"><span>Total time <em class="unit">(h:mm)</em></span><b>${fmtHM(minutes)}</b></div>
      <div class="tile"><span>Day streak</span><b>${store.streak(all)}</b></div>
      <div class="tile"><span>Best score</span><b>${best ?? '—'}</b></div>
    </div>
    <div class="prog-ctrl">
      <div class="seg prog-tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-pt="${k}" class="${ui.progressTab === k ? 'on' : ''}" aria-selected="${ui.progressTab === k}">${l}</button>`).join('')}</div>
      ${ui.progressTab !== 'calendar' && ui.progressTab !== 'history' ? `<div class="seg range">${ranges.map(([k, l]) => `<button data-rg="${k}" class="${ui.range === k ? 'on' : ''}">${l}</button>`).join('')}</div>` : ''}
    </div>
    <div class="card chart-card" id="chartCard"></div>`;

  p.onclick = (e) => {
    const pt = e.target.closest('[data-pt]');
    if (pt) { ui.progressTab = pt.dataset.pt; renderProgress(); return; }
    const rg = e.target.closest('[data-rg]');
    if (rg) { ui.range = rg.dataset.rg; renderProgress(); return; }
    const row = e.target.closest('[data-id]');
    if (row) { ui.detailId = row.dataset.id; ui.resultsTab = 'summary'; renderProgress(); return; }
    const pg = e.target.closest('[data-pg]');
    if (pg) { ui.historyPage += Number(pg.dataset.pg); renderProgress(); }
  };
  p.onchange = (e) => { if (toggleShow(e) === 'q') renderProgress(); };

  const since = ui.range === 'all' ? 0 : Date.now() - Number(ui.range) * 864e5;
  const inRange = all.filter((s) => new Date(s.date).getTime() >= since);
  const card = $('#chartCard', p);
  card.classList.toggle('quality-card', ui.progressTab === 'quality');

  if (ui.progressTab === 'history') {
    renderHistoryList(card);
  } else if (ui.progressTab === 'quality') {
    // Quality per session, with optional Breathing / Stillness / Face (same 0-100 scale) and a separate
    // breath-rate strip (different unit, so it gets its own axis below rather than a second y-scale).
    const show = { ...DEFAULT_QUALITY_SHOW, ...settings.qualityShow };
    // One shared timeline for every chart on this tab: each session (scored or untimed) gets one slot,
    // in date order, so a session lines up vertically across Quality, Breath rate and Undisrupted time.
    const seq = inRange.filter((s) => s.score != null || s.untimed);
    const pick = (k) => seq.map((s, i) => ({ x: i, y: s.components?.[k] })).filter((p) => p.y != null);
    const series = [
      { key: 'q', label: 'Quality', cls: 's-quality', width: 2.8, points: seq.map((s, i) => ({ x: i, y: s.score })).filter((p) => p.y != null) },
      show.breathing && { key: 'breathing', label: 'Breathing', cls: 's-breath', width: 1.8, points: pick('breathing') },
      show.stillness && { key: 'stillness', label: 'Stillness', cls: 's-still', width: 1.8, points: pick('stillness') },
      show.face && { key: 'face', label: 'Face', cls: 's-face', width: 1.8, points: pick('face') },
    ].filter(Boolean);
    const rates = seq.map((s, i) => ({ x: i, y: s.breath?.rate })).filter((p) => p.y != null);
    const axis = { xMin: -0.5, xMax: Math.max(0, seq.length - 1) + 0.5, ml: 36 }; // half a slot of padding each side
    const sAt = (x) => seq[Math.round(clampIdx(x, seq.length))];
    const dateLabel = (x) => { const s = sAt(x); return s ? fmtDate(s.date, { day: 'numeric', month: 'short' }) : ''; };
    card.innerHTML = `<div class="chart-head"><span class="chart-title">Quality per session</span>
        ${seriesToggles('q', [['breathing', 'Breathing', 's-breath'], ['stillness', 'Stillness', 's-still'], ['face', 'Face', 's-face'], ['rate', 'Breath rate', 's-rate']], show,
          '<span class="tgl fixed"><i class="lg-line s-quality"></i>Quality</span>')}</div>
      <div class="chart-host" id="ph"></div>
      ${show.rate ? '<div class="chart-host rate-strip" id="rateStrip"></div>' : ''}
      <div class="chart-head ut-head"><span class="chart-title">Undisrupted time per session <span class="sub">(untimed, minutes)</span></span>
        <span class="legend"><span><i style="background:var(--accent-mid)"></i>Undisrupted stretch</span><span><i style="background:var(--accent)"></i>Personal best stretch</span></span></div>
      <div class="chart-host ut-chart" id="utChart"></div>`;
    const tipAt = (x, v) => {
      const s = sAt(x);
      if (!s) return '';
      return [`<b>${fmtDate(s.date)} ${fmtTime(s.date)}</b> · ${s.untimed ? 'untimed' : fmtLen(s.planned)}`,
        s.score != null ? `Quality: ${s.score}${isPass(s) ? ' (goal met)' : ''}` : 'Not scored',
        v.breathing != null ? `Breathing: ${v.breathing}` : '', v.stillness != null ? `Stillness: ${v.stillness}` : '', v.face != null ? `Face: ${v.face}` : '',
        show.rate && s.breath?.rate != null ? `Breath rate: ${s.breath.rate}/min` : ''].filter(Boolean).join('<br>');
    };
    chart($('#ph', card), (h) => multiLineChart(h, {
      series, ...axis, threshold: settings.threshold, markers: true, snap: true,
      label: 'Quality and its parts per session', empty: 'Complete a session with the camera to see your quality trend.',
      xLabel: dateLabel, tip: tipAt,
    }));
    if (show.rate) {
      chart($('#rateStrip', card), (h) => multiLineChart(h, {
        series: [{ key: 'rate', label: 'Breath rate', cls: 's-rate', width: 1.8, points: rates }],
        ...axis, yMax: 30, ticks: [0, 15, 30], markers: true, snap: true, title: 'Breath rate (breaths/min)',
        label: 'Breath rate per session', empty: 'Breath rate: no data yet',
        tip: (x) => { const s = sAt(x); return s?.breath?.rate != null ? `<b>${s.breath.rate}/min</b><br>${fmtDate(s.date)} ${fmtTime(s.date)}` : ''; },
      }));
    }
    // Undisrupted time: one bar per untimed session (same slots as above), stacked from its undisrupted stretches.
    const bestLen = Math.max(0, ...all.filter((s) => s.untimed).flatMap((s) => stretchesOf(s).map((st) => st.len)));
    const bars = seq.map((s, idx) => ({ s, idx })).filter(({ s }) => s.untimed).map(({ s, idx }) => {
      const st = stretchesOf(s);
      const total = st.reduce((t, x) => t + x.len, 0);
      return {
        x: idx,
        label: fmtDate(s.date, { day: 'numeric', month: 'short' }),
        segments: st.map((x, i) => ({
          value: x.len / 60,
          cls: x.len === bestLen && bestLen > 0 ? 'pass' : '',
          tip: `<b>Stretch ${i + 1} of ${st.length}: ${fmtClock(x.len)}${x.approx ? ' (approx.)' : ''}</b>${x.len === bestLen ? ' · personal best' : ''}<br>`
            + `Ended: ${DISRUPTION_REASONS[x.end] ?? '—'}<br>${fmtDate(s.date)} ${fmtTime(s.date)} · ${fmtClock(total)} undisrupted in ${fmtClock(s.actual)}`,
        })),
      };
    });
    chart($('#utChart', card), (h) => stackedBarChart(h, {
      bars, ...axis, xLabel: dateLabel, minMax: 1, label: 'Undisrupted minutes per untimed session, stacked by stretch',
      empty: 'No untimed sessions in this range yet. Choose Length → Untimed on the Session tab.',
    }));
  } else {
    const days = new Map();
    for (const s of all) {
      const k = store.dayKey(s.date);
      const d = days.get(k) || { minutes: 0, count: 0 };
      d.minutes += s.actual / 60;
      d.count++;
      days.set(k, d);
    }
    card.innerHTML = `<div class="chart-head"><span class="chart-title">Practice calendar <span class="sub">(hours:minutes per day)</span></span>
      <span class="legend">Less <span class="lg-heat">${[0, 1, 2, 3, 4].map((l) => `<i class="hl${l}" style="background:var(--accent);opacity:${[0.08, 0.25, 0.45, 0.7, 1][l]}"></i>`).join('')}</span> More</span></div>
      <div class="chart-host" id="ph"></div>`;
    chart($('#ph', card), (h) => heatmap(h, {
      days, key: store.dayKey, label: 'Practice calendar',
      cellText: (info) => fmtHM(info.minutes),
      tip: (d, info) => `<b>${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</b><br>${info ? `${fmtHM(info.minutes)} practised · ${info.count} session${info.count > 1 ? 's' : ''}` : 'No practice'}`,
    }));
  }
}

// Checkbox row that doubles as the graph legend. `prefix` scopes the setting (q = Quality, t = timeline).
function seriesToggles(prefix, items, state, extra = '') {
  return `<div class="series-toggles" role="group" aria-label="Show on graph">${extra}${items.map(([k, l, cls]) =>
    `<label class="tgl"><input type="checkbox" data-show="${prefix}:${k}"${state[k] ? ' checked' : ''}><i class="lg-line ${cls}"></i>${l}</label>`).join('')}</div>`;
}
const clampIdx = (x, n) => Math.max(0, Math.min(n - 1, x));

// Undisrupted stretches of an untimed session. Newer sessions store them exactly; older ones are rebuilt
// from their logged breaks (the final stretch is approximate, since the restart time wasn't saved).
function stretchesOf(s) {
  if (s.stretches?.length) return s.stretches;
  const d = s.disruptions || [];
  const out = d.map((x) => ({ len: x.stretch, end: x.reason }));
  if (!d.length) out.push({ len: s.undisrupted ?? s.actual, end: s.endReason || 'manual' });
  else if (s.endReason === 'manual') {
    const finalLen = Math.max(0, s.actual - d[d.length - 1].t - 5);
    if (finalLen > 0) out.push({ len: finalLen, end: 'manual', approx: true });
  }
  return out.filter((x) => x.len > 0);
}

// ---------- Settings ----------
function renderSettings() {
  const p = $('#panel-settings');
  const tabs = [['appearance', 'Look'], ['practice', 'Session'], ['voice', 'Voice'], ['data', 'Data'], ['about', 'About']];
  p.innerHTML = `<header class="ph"><h1>Settings</h1></header>
    <div class="seg" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-st="${k}" class="${ui.settingsTab === k ? 'on' : ''}" aria-selected="${ui.settingsTab === k}">${l}</button>`).join('')}</div>
    <div class="card set-body" id="setBody"></div>`;
  const body = $('#setBody', p);
  const seg = (key, list) => `<div class="seg">${list.map(([v, l]) => `<button data-seg="${key}" data-v="${v}" class="${String(settings[key]) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const sw = (key) => `<label class="switch"><input type="checkbox" data-sw="${key}"${settings[key] ? ' checked' : ''}><span></span></label>`;
  const row = (title, desc, ctl) => `<div class="set-row"><div class="lbl"><b>${title}</b>${desc ? `<span>${desc}</span>` : ''}</div><div class="ctl">${ctl}</div></div>`;

  if (ui.settingsTab === 'appearance') {
    body.innerHTML = `<div class="card-h"><h2>Theme</h2><span class="sub">Calming palettes, light and dark</span></div>
      <div class="theme-grid">${THEMES.map((t) => `<button class="theme-btn${settings.theme === t.id ? ' sel' : ''}" data-theme-id="${t.id}" aria-pressed="${settings.theme === t.id}">
        <span class="sw" style="background:${t.id === 'system' ? `linear-gradient(90deg, ${t.sw[0]} 50%, ${t.sw[1]} 50%)` : t.sw[0]}"><i style="background:${t.sw[1]}"></i><i style="background:${t.sw[2]}"></i></span>
        <span class="nm">${t.name}</span></button>`).join('')}</div>`;
  } else if (ui.settingsTab === 'practice') {
    body.innerHTML = `<div class="set-list">
      ${row('Quality goal', 'Score needed for a session to count', `<input type="range" min="50" max="90" step="5" value="${settings.threshold}" data-range="threshold"><output>${settings.threshold}</output>`)}
      ${row('Untimed: on disruption', 'Log a break and keep going, or end the session', seg('untimedOnDisrupt', [['continue', 'Keep going'], ['end', 'End']]))}
      ${row('Disruption sensitivity', 'How easily untimed sessions count a disruption', seg('disruptSensitivity', [['gentle', 'Gentle'], ['normal', 'Normal'], ['strict', 'Strict']]))}
      ${row('Gentle nudges', 'Timed sessions: soft chime if you become restless', sw('nudge'))}
      ${row('Camera preview', 'Show a small camera view during sessions', sw('showCamera'))}
      ${row('Beta metrics', 'Estimate heart rate and breathing from the camera', sw('betaMetrics'))}
      ${row('Ambient volume', '', `<input type="range" min="0.05" max="1" step="0.05" value="${settings.ambientVolume}" data-range="ambientVolume"><output>${Math.round(settings.ambientVolume * 100)}</output>`)}
    </div>`;
  } else if (ui.settingsTab === 'voice') {
    const styleOn = (r, pt) => Math.abs(settings.voiceRate - r) < 0.01 && Math.abs(settings.voicePitch - pt) < 0.01;
    body.innerHTML = audio.ttsSupported() ? `<div class="set-list">
      ${row('Voice', '<span id="voiceCount">Loading voices…</span>', '<select id="voiceSel" class="voice-sel" aria-label="Voice"><option value="">Automatic</option></select>')}
      <div class="set-row"><div class="lbl"><b>Style</b><span>Presets for speed and pitch</span></div></div>
      <div class="seg style-seg">${VOICE_STYLES.map(([k, l, r, pt]) => `<button data-style="${k}" class="${styleOn(r, pt) ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${row('Speed', '', `<input type="range" min="0.6" max="1.2" step="0.05" value="${settings.voiceRate}" data-range="voiceRate"><output>${settings.voiceRate}</output>`)}
      ${row('Pitch', '', `<input type="range" min="0.5" max="1.5" step="0.05" value="${settings.voicePitch}" data-range="voicePitch"><output>${settings.voicePitch}</output>`)}
      ${row('Volume', '', `<input type="range" min="0.1" max="1" step="0.05" value="${settings.voiceVolume}" data-range="voiceVolume"><output>${Math.round(settings.voiceVolume * 100)}</output>`)}
      <div class="set-row"><button class="btn primary" data-act="preview">Preview voice</button><span class="sub voice-hint">More voices: Windows Settings → Time &amp; language → Speech</span></div>
    </div>` : '<p class="sub">Spoken guidance is not available in this browser. Bells and the breathing guide still work.</p>';
    if (audio.ttsSupported()) fillVoices();
  } else if (ui.settingsTab === 'data') {
    const n = store.getSessions().length;
    body.innerHTML = `<div class="card-h"><h2>Your data</h2><span class="sub">${n} session${n === 1 ? '' : 's'} stored on this device</span></div>
      <div class="data-actions">
        <button class="btn" data-act="json">Export JSON (backup)</button>
        <button class="btn" data-act="csv">Export CSV (spreadsheet)</button>
        <button class="btn" data-act="import">Import JSON backup</button>
        <button class="btn danger" data-act="wipe">Delete all sessions</button>
      </div>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
      <p class="sub" style="margin-top:14px">Use export and import to move your history between your PC and phone. Imports are merged; existing sessions are kept.</p>`;
  } else {
    body.innerHTML = `<div class="about">
      <p><b>Stillpoint</b> · camera-guided meditation with a quality score after each session.</p>
      <p><b>Privacy.</b> Face analysis runs entirely on this device. No images or video are stored or sent anywhere. Only the session numbers you see in History are saved, locally.</p>
      <p><b>How the score works.</b> Breathing (40%: rate and regularity from shoulder and chest motion; 6-10 breaths/min scores highest), Stillness (35%: head stability, movement energy and fidgets) and Face (25%: brow lowering AU4, lip pressing AU23/24 and jaw tension, both how strong and how often they appear) are combined into a 0-100 score. Nodding off lowers the score and is flagged as drowsy. Keep your face, shoulders and upper chest in view. The heart-rate estimate is experimental.</p>
      <p><b>Not a medical device.</b> Stillpoint is for relaxation and practice. It does not diagnose or treat any condition. Stop any session if you feel distressed.</p>
    </div>`;
  }

  p.onclick = (e) => {
    const st = e.target.closest('[data-st]');
    if (st) { ui.settingsTab = st.dataset.st; renderSettings(); return; }
    const th = e.target.closest('[data-theme-id]');
    if (th) { setSetting('theme', th.dataset.themeId); applyTheme(); renderSettings(); return; }
    const sg = e.target.closest('[data-seg]');
    if (sg) {
      const k = sg.dataset.seg;
      setSetting(k, typeof settings[k] === 'number' ? Number(sg.dataset.v) : sg.dataset.v);
      renderSettings();
      return;
    }
    const sty = e.target.closest('[data-style]');
    if (sty) {
      const [, , r, pt] = VOICE_STYLES.find((v) => v[0] === sty.dataset.style);
      setSetting('voiceRate', r);
      setSetting('voicePitch', pt);
      renderSettings();
      audio.speak(VOICE_SAMPLE, voiceOpts());
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'preview') audio.speak(VOICE_SAMPLE, voiceOpts());
    if (act === 'json') download(`stillpoint-${store.dayKey(new Date())}.json`, JSON.stringify(store.getSessions(), null, 2), 'application/json');
    if (act === 'csv') download(`stillpoint-${store.dayKey(new Date())}.csv`, store.toCSV(store.getSessions()), 'text/csv');
    if (act === 'import') $('#importFile').click();
    if (act === 'wipe' && confirm('Delete ALL sessions permanently? This cannot be undone. Consider exporting a backup first.')) {
      store.replaceSessions([]);
      lastResult = null;
      toast('All sessions deleted');
      renderSettings();
    }
  };
  p.onchange = async (e) => {
    if (e.target.dataset.sw) setSetting(e.target.dataset.sw, e.target.checked);
    if (e.target.id === 'voiceSel') {
      setSetting('voiceURI', e.target.value);
      audio.speak(VOICE_SAMPLE, voiceOpts());
    }
    if (e.target.id === 'importFile' && e.target.files[0]) importFile(e.target.files[0]);
  };
  p.oninput = (e) => {
    const k = e.target.dataset.range;
    if (!k) return;
    const v = Number(e.target.value);
    setSetting(k, v);
    e.target.nextElementSibling.textContent = k === 'ambientVolume' || k === 'voiceVolume' ? Math.round(v * 100) : v;
    if (k === 'voiceRate' || k === 'voicePitch') {
      $$('[data-style]', p).forEach((b) => {
        const [, , r, pt] = VOICE_STYLES.find((s) => s[0] === b.dataset.style);
        b.classList.toggle('on', Math.abs(settings.voiceRate - r) < 0.01 && Math.abs(settings.voicePitch - pt) < 0.01);
      });
    }
  };
}

const shortVoiceName = (v) => v.name.replace(/^Microsoft\s+/, '').replace(/\s+Online \(Natural\)/, ' (Natural)').replace(/\s+-\s+.*$/, '');

async function fillVoices() {
  const voices = await audio.listVoices();
  const sel = $('#voiceSel');
  if (!sel) return;
  const locale = navigator.language || 'en';
  const mine = locale.slice(0, 2).toLowerCase();
  let names;
  try { names = new Intl.DisplayNames([locale], { type: 'language' }); } catch { names = null; }
  const langName = (c) => { try { return names?.of(c) || c; } catch { return c; } };
  const groups = new Map();
  for (const v of voices) {
    const code = (v.lang || 'und').split(/[-_]/)[0].toLowerCase();
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push(v);
  }
  const order = [...groups.keys()].sort((a, b) =>
    (b === mine) - (a === mine) || (b === 'en') - (a === 'en') || langName(a).localeCompare(langName(b)));
  const auto = audio.defaultVoice(voices);
  sel.innerHTML = `<option value="">Automatic${auto ? ` (${esc(shortVoiceName(auto))})` : ''}</option>` +
    order.map((c) => `<optgroup label="${esc(langName(c))}">${groups.get(c)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((v) => `<option value="${esc(v.voiceURI)}"${v.voiceURI === settings.voiceURI ? ' selected' : ''}>${esc(shortVoiceName(v))} · ${esc(v.lang)}${v.localService ? '' : ' · online'}</option>`)
      .join('')}</optgroup>`).join('');
  if (settings.voiceURI && !voices.some((v) => v.voiceURI === settings.voiceURI)) sel.value = '';
  const count = $('#voiceCount');
  if (count) count.textContent = voices.length ? `${voices.length} voices on this device` : 'No voices found';
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importFile(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data)) throw new Error('not a list');
    const valid = data.filter((s) => s && typeof s.id === 'string' && typeof s.date === 'string' && typeof s.planned === 'number');
    const existing = store.getSessions();
    const ids = new Set(existing.map((s) => s.id));
    const fresh = valid.filter((s) => !ids.has(s.id));
    store.replaceSessions([...existing, ...fresh]);
    toast(`Imported ${fresh.length} new session${fresh.length === 1 ? '' : 's'}${valid.length - fresh.length ? ` (${valid.length - fresh.length} already present)` : ''}.`);
    renderSettings();
  } catch {
    toast('That file is not a Stillpoint JSON backup.');
  }
}

// ---------- small popover menus (Breathing pattern) ----------
function toggleMenu(menu, open) {
  if (!menu) return;
  const list = $('.menu-list', menu), btn = $('.menu-btn', menu);
  list.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  if (open) {
    // Open upward when there isn't room below (e.g. on phones, where the options sit near the bottom).
    const r = btn.getBoundingClientRect();
    list.classList.toggle('up', innerHeight - r.bottom < list.offsetHeight + 12 && r.top > list.offsetHeight + 12);
    ($('[aria-selected="true"]', list) || $('[data-br]', list))?.focus();
  }
}
document.addEventListener('click', (e) => {
  for (const m of $$('.menu')) if (!m.contains(e.target)) toggleMenu(m, false);
});
document.addEventListener('keydown', (e) => {
  const list = e.target.closest?.('.menu-list');
  if (e.key === 'Escape') { for (const m of $$('.menu')) toggleMenu(m, false); return; }
  if (list && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const items = $$('[role="option"]', list), i = items.indexOf(e.target);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  }
});

// ---------- field descriptions: hover (mouse), tap (touch) or focus (keyboard) any [data-tip] ----------
const hoverTip = Object.assign(document.createElement('div'), { className: 'hover-tip' });
hoverTip.setAttribute('role', 'tooltip');
document.body.append(hoverTip);
let tipTarget = null;
function showHoverTip(el) {
  if (!el.dataset.tip) return;
  tipTarget = el;
  hoverTip.textContent = el.dataset.tip;
  hoverTip.classList.add('show');
  const r = el.getBoundingClientRect();
  const tw = hoverTip.offsetWidth, th = hoverTip.offsetHeight;
  const x = Math.max(8, Math.min(innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
  let y = r.top - th - 8;
  if (y < 8) y = r.bottom + 8;
  hoverTip.style.left = `${x}px`;
  hoverTip.style.top = `${y}px`;
}
function hideHoverTip() {
  tipTarget = null;
  hoverTip.classList.remove('show');
}
document.addEventListener('pointerover', (e) => {
  const el = e.target.closest('[data-tip]');
  if (el && el !== tipTarget && e.pointerType === 'mouse') showHoverTip(el);
});
document.addEventListener('pointerout', (e) => {
  const el = e.target.closest('[data-tip]');
  if (el && e.pointerType === 'mouse' && !el.contains(e.relatedTarget)) hideHoverTip();
});
document.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'mouse') return;
  const el = e.target.closest('[data-tip]');
  if (el && el !== tipTarget) showHoverTip(el); else hideHoverTip();
});
document.addEventListener('focusin', (e) => { const el = e.target.closest?.('[data-tip]'); if (el) showHoverTip(el); });
document.addEventListener('focusout', (e) => { if (e.target.closest?.('[data-tip]')) hideHoverTip(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideHoverTip(); });

// ---------- boot ----------
let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (ui.tab === 'progress' && ui.progressTab === 'history' && !ui.detailId) renderProgress();
  }, 150);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && run) finishSession(false);
});

applyTheme();
render();
if (SIMULATED) toast('Test mode: simulated camera');
