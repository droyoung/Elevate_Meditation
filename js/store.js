// Local-first persistence (localStorage). Only metrics are stored — never video.
const KEY_SESSIONS = 'stillpoint.sessions.v1';
const KEY_SETTINGS = 'stillpoint.settings.v1';

export const LENGTHS = [30, 60, 120, 180, 300, 420, 600, 720, 900];

export const DEFAULT_SETTINGS = {
  theme: 'system',
  threshold: 70,             // quality goal (0-100)
  length: 30,
  untimed: true,             // untimed mode (default): meditate until a disruption
  untimedOnDisrupt: 'continue', // 'continue' (default: log breaks, track longest stretch) | 'end'
  disruptSensitivity: 'normal', // 'gentle' | 'normal' | 'strict'
  guidance: 'voice',         // 'voice' | 'bells' | 'silent'
  ambient: 'none',           // 'none' | 'rain' | 'ocean' | 'brown'
  breathing: 'free',         // 'free' | 'box' | '478' | 'coherent'
  nudge: false,
  showCamera: false,
  betaMetrics: true,
  voiceURI: '',              // '' = automatic (calmest available voice)
  voiceRate: 0.9,
  voicePitch: 0.95,
  voiceVolume: 0.9,
  ambientVolume: 0.4,
  qualityShow: { breathing: true, stillness: true, face: true, rate: false },  // Progress → Quality graph
  timelineShow: { breath: true, still: true, face: true, rate: false },      // Session timeline graph
};

function read(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}
function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.warn('Storage write failed', e);
    return false;
  }
}

// Bump when a default changes in a way existing saved settings should pick up once.
const SETTINGS_VERSION = 3;

export function getSettings() {
  const saved = read(KEY_SETTINGS, {});
  const v = saved.version ?? 1;
  if (v < 2) saved.untimed = true;                  // v2: Untimed became the default mode
  if (v < 3) saved.untimedOnDisrupt = 'continue';   // v3: "Keep going" became the default
  saved.version = SETTINGS_VERSION;
  return { ...DEFAULT_SETTINGS, ...saved };
}
export const saveSettings = (s) => write(KEY_SETTINGS, s);

export const getSessions = () => read(KEY_SESSIONS, []);
export const replaceSessions = (arr) => write(KEY_SESSIONS, arr);
export function addSession(rec) {
  const all = getSessions();
  all.push(rec);
  return write(KEY_SESSIONS, all);
}
export function updateSession(id, patch) {
  const all = getSessions();
  const i = all.findIndex((s) => s.id === id);
  if (i >= 0) {
    all[i] = { ...all[i], ...patch };
    write(KEY_SESSIONS, all);
  }
}
export function deleteSession(id) {
  write(KEY_SESSIONS, getSessions().filter((s) => s.id !== id));
}

export const isPass = (s, settings) =>
  !!s && s.completed && s.score != null && s.score >= settings.threshold;

// Longest planned length completed at or above the quality goal (seconds), or null.
export function longestAtGoal(sessions, settings) {
  const passed = sessions.filter((s) => !s.untimed && isPass(s, settings)).map((s) => s.planned);
  return passed.length ? Math.max(...passed) : null;
}

// Longest undisrupted stretch across untimed sessions (seconds), or null.
export function bestUndisrupted(sessions) {
  const u = sessions.filter((s) => s.untimed && s.undisrupted > 0).map((s) => s.undisrupted);
  return u.length ? Math.max(...u) : null;
}

export const dayKey = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

export function streak(sessions) {
  const days = new Set(sessions.map((s) => dayKey(s.date)));
  const d = new Date();
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1); // streak still alive if practised yesterday
  let n = 0;
  while (days.has(dayKey(d))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

export function toCSV(sessions) {
  const cols = ['id', 'date', 'mode', 'plannedSec', 'actualSec', 'completed', 'score',
    'breathingScore', 'stillnessScore', 'faceScore', 'breathRate', 'breathVariability', 'exhaleInhale', 'sighs',
    'fidgets', 'nods', 'headDrops', 'drowsy', 'inViewPct', 'heartRateBeta', 'breathingPattern', 'mood', 'note',
    'untimed', 'undisruptedSec', 'disruptions', 'endReason'];
  const esc = (v) => {
    if (v == null) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = sessions.map((s) => [
    s.id, s.date, s.mode, s.planned, s.actual, s.completed, s.score,
    s.components?.breathing, s.components?.stillness, s.components?.face,
    s.breath?.rate, s.breath?.cv, s.breath?.ie, s.breath?.sighs,
    s.events?.fidgets, s.events?.nods, s.events?.drops, s.drowsy, s.quality?.inViewPct,
    s.beta?.hr?.bpm, s.breathing, s.mood, s.note,
    !!s.untimed, s.undisrupted, s.disruptions?.length, s.endReason,
  ].map(esc).join(','));
  return [cols.join(','), ...rows].join('\n');
}
