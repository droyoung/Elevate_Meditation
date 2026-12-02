// Small dependency-free SVG charts that size themselves to their container and follow the theme via CSS classes.
const NS = 'http://www.w3.org/2000/svg';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function s(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}

function prep(host, label) {
  host.innerHTML = '';
  const w = Math.max(10, host.clientWidth);
  const h = Math.max(10, host.clientHeight);
  const svg = s('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, class: 'chart-svg', role: 'img', 'aria-label': label || 'Chart' });
  host.appendChild(svg);
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.setAttribute('role', 'tooltip');
  host.appendChild(tip);
  return { svg, tip, w, h };
}

function placeTip(host, tip, x, y, html) {
  tip.innerHTML = html;
  tip.style.display = 'block';
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  let lx = x + 12;
  if (lx + tw > host.clientWidth - 4) lx = x - tw - 12;
  let ly = y - th - 10;
  if (ly < 0) ly = y + 12;
  tip.style.left = `${Math.max(0, lx)}px`;
  tip.style.top = `${ly}px`;
}

function empty(host, msg) {
  host.innerHTML = `<div class="chart-empty">${msg}</div>`;
}

// Re-draw whenever the host changes size (also performs the first draw).
export function mount(host, draw) {
  const ro = new ResizeObserver(() => {
    cancelAnimationFrame(host._raf);
    host._raf = requestAnimationFrame(() => draw(host));
  });
  ro.observe(host);
  return ro;
}

export function lineChart(host, o) {
  const pts = o.points || [];
  if (!pts.length) return empty(host, o.empty || 'No data yet');
  const { svg, tip, w, h } = prep(host, o.label);
  const compact = !!o.compact;
  const m = { l: compact ? 28 : 36, r: compact ? 8 : 14, t: compact ? 22 : 14, b: o.xLabel ? 24 : 10 };
  const yMin = o.yMin ?? 0, yMax = o.yMax ?? 100;
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  if (iw < 20 || ih < 20) return;
  const n = pts.length;
  const X = (i) => m.l + (n === 1 ? iw / 2 : (i * iw) / (n - 1));
  const Y = (v) => m.t + ih - ((clamp(v, yMin, yMax) - yMin) / (yMax - yMin)) * ih;

  if (o.title) s('text', { x: 0, y: 13, class: 'c-title' }, svg).textContent = o.title;
  const ticks = o.ticks || (compact || ih < 120 ? [0, 50, 100] : [0, 25, 50, 75, 100]);
  for (const t of ticks) {
    s('line', { x1: m.l, x2: w - m.r, y1: Y(t), y2: Y(t), class: 'c-grid' }, svg);
    s('text', { x: m.l - 6, y: Y(t) + 3.5, class: 'c-axis', 'text-anchor': 'end' }, svg).textContent = t;
  }
  if (o.threshold != null) {
    s('line', { x1: m.l, x2: w - m.r, y1: Y(o.threshold), y2: Y(o.threshold), class: 'c-thr' }, svg);
    if (!compact) {
      s('text', { x: w - m.r, y: Y(o.threshold) - 5, class: 'c-thr-label', 'text-anchor': 'end' }, svg).textContent = `Goal ${o.threshold}`;
    }
  }
  if (o.xLabel) {
    const idx = [...new Set(n === 1 ? [0] : [0, Math.round((n - 1) / 2), n - 1])];
    idx.forEach((i, j) => {
      const anchor = n === 1 ? 'middle' : j === 0 ? 'start' : j === idx.length - 1 ? 'end' : 'middle';
      s('text', { x: X(i), y: h - 6, class: 'c-axis', 'text-anchor': anchor }, svg).textContent = o.xLabel(pts[i], i);
    });
  }
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
  if (n > 1) {
    s('path', { d: `${d}L${X(n - 1).toFixed(1)},${m.t + ih}L${X(0).toFixed(1)},${m.t + ih}Z`, class: 'c-area' }, svg);
    s('path', { d, class: 'c-line' }, svg);
  }
  if (n === 1 || (!compact && n <= 40)) pts.forEach((p, i) => s('circle', { cx: X(i), cy: Y(p.y), r: 4, class: 'c-dot' }, svg));

  const cross = s('line', { y1: m.t, y2: m.t + ih, class: 'c-cross', visibility: 'hidden' }, svg);
  const hi = s('circle', { r: 5, class: 'c-dot', visibility: 'hidden' }, svg);
  const hit = s('rect', { x: m.l - 8, y: 0, width: iw + 16, height: h, fill: 'transparent' }, svg);
  const move = (e) => {
    const r = svg.getBoundingClientRect();
    const i = n === 1 ? 0 : clamp(Math.round(((e.clientX - r.left - m.l) / iw) * (n - 1)), 0, n - 1);
    const p = pts[i];
    cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.setAttribute('visibility', 'visible');
    hi.setAttribute('cx', X(i)); hi.setAttribute('cy', Y(p.y)); hi.setAttribute('visibility', 'visible');
    placeTip(host, tip, X(i), Y(p.y), o.tip ? o.tip(p, i) : String(p.y));
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', () => {
    tip.style.display = 'none';
    cross.setAttribute('visibility', 'hidden');
    hi.setAttribute('visibility', 'hidden');
  });
}

// Several series on one 0-100 time axis (x in seconds). Each series: { key, label, cls, width, points:[{x,y}] }.
// Hover shows a crosshair and a tooltip built by o.tip(x, valuesByKey, neighboursByKey).
export function multiLineChart(host, o) {
  const series = (o.series || []).filter((s) => s.points.length > 0);
  if (!series.length) return empty(host, o.empty || 'No data yet');
  const { svg, tip, w, h } = prep(host, o.label);
  const m = { l: o.ml ?? 30, r: 10, t: o.title ? 18 : 8, b: o.xLabel ? 22 : 8 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  if (iw < 20 || ih < 16) return;
  const yMax = o.yMax ?? 100;
  let xMin = o.xMin ?? Math.min(...series.map((s) => s.points[0].x));
  let xMax = o.xMax ?? Math.max(...series.map((s) => s.points[s.points.length - 1].x));
  if (xMax - xMin < 1e-6) { xMin -= 0.5; xMax += 0.5; } // a single point sits in the middle
  const X = (x) => m.l + ((x - xMin) / (xMax - xMin)) * iw;
  const Y = (v) => m.t + ih - (clamp(v, 0, yMax) / yMax) * ih;
  if (o.title) s('text', { x: 0, y: 12, class: 'c-title' }, svg).textContent = o.title;
  for (const t of o.ticks || [0, yMax / 2, yMax]) {
    s('line', { x1: m.l, x2: w - m.r, y1: Y(t), y2: Y(t), class: 'c-grid' }, svg);
    s('text', { x: m.l - 6, y: Y(t) + 3.5, class: 'c-axis', 'text-anchor': 'end' }, svg).textContent = t;
  }
  if (o.threshold != null) {
    s('line', { x1: m.l, x2: w - m.r, y1: Y(o.threshold), y2: Y(o.threshold), class: 'c-thr' }, svg);
    s('text', { x: w - m.r, y: Y(o.threshold) - 5, class: 'c-thr-label', 'text-anchor': 'end' }, svg).textContent = `Goal ${o.threshold}`;
  }
  if (o.xLabel) {
    const marks = o.xMin === o.xMax ? [[(xMin + xMax) / 2, 'middle']] : [[xMin, 'start'], [(xMin + xMax) / 2, 'middle'], [xMax, 'end']];
    marks.forEach(([x, anchor]) => {
      s('text', { x: X(x), y: h - 6, class: 'c-axis', 'text-anchor': anchor }, svg).textContent = o.xLabel(x);
    });
  }
  for (const se of series) {
    if (se.points.length > 1) {
      const d = se.points.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
      s('path', { d, class: `c-series ${se.cls || ''}`, style: `stroke-width:${se.width || 2}px` }, svg);
    }
    if (o.markers && se.points.length <= 40) {
      se.points.forEach((p) => s('circle', { cx: X(p.x), cy: Y(p.y), r: 3.5, class: `c-sdot ${se.cls || ''}` }, svg));
    }
  }
  const nearest = (pts, x) => {
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid].x < x) lo = mid; else hi = mid; }
    return Math.abs(pts[lo].x - x) <= Math.abs(pts[hi].x - x) ? lo : hi;
  };
  const cross = s('line', { y1: m.t, y2: m.t + ih, class: 'c-cross', visibility: 'hidden' }, svg);
  const dots = series.map((se) => s('circle', { r: 4, class: `c-sdot ${se.cls || ''}`, visibility: 'hidden' }, svg));
  const hit = s('rect', { x: m.l, y: 0, width: iw, height: h, fill: 'transparent' }, svg);
  const move = (e) => {
    const r = svg.getBoundingClientRect();
    let x = xMin + clamp((e.clientX - r.left - m.l) / iw, 0, 1) * (xMax - xMin);
    if (o.snap) x = clamp(Math.round(x), Math.ceil(xMin), Math.floor(xMax)); // one slot per session
    const vals = {}, neigh = {};
    let topY = m.t + ih;
    series.forEach((se, i) => {
      const k = nearest(se.points, x), p = se.points[k];
      const inRange = x >= se.points[0].x - 1 && x <= se.points[se.points.length - 1].x + 1;
      dots[i].setAttribute('visibility', inRange ? 'visible' : 'hidden');
      if (!inRange) return;
      vals[se.key] = p.y;
      neigh[se.key] = { prev: se.points[Math.max(0, k - 1)].y, next: se.points[Math.min(se.points.length - 1, k + 1)].y };
      dots[i].setAttribute('cx', X(p.x)); dots[i].setAttribute('cy', Y(p.y));
      topY = Math.min(topY, Y(p.y));
    });
    cross.setAttribute('x1', X(x)); cross.setAttribute('x2', X(x)); cross.setAttribute('visibility', 'visible');
    placeTip(host, tip, X(x), topY, o.tip ? o.tip(x, vals, neigh) : '');
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', () => {
    tip.style.display = 'none';
    cross.setAttribute('visibility', 'hidden');
    dots.forEach((d) => d.setAttribute('visibility', 'hidden'));
  });
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const k of [1, 2, 2.5, 5, 10]) if (k * p >= v) return k * p;
  return 10 * p;
}

const barPath = (x, y, w, h, r) => {
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};

export function barChart(host, o) {
  const bars = o.bars || [];
  if (!bars.length) return empty(host, o.empty || 'No data yet');
  const { svg, tip, w, h } = prep(host, o.label);
  const m = { l: 36, r: 10, t: 14, b: 24 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  if (iw < 20 || ih < 20) return;
  const max = niceMax(Math.max(o.minMax || 1, ...bars.map((b) => b.value)));
  const Y = (v) => m.t + ih - (v / max) * ih;
  for (const t of [0, max / 2, max]) {
    s('line', { x1: m.l, x2: w - m.r, y1: Y(t), y2: Y(t), class: 'c-grid' }, svg);
    s('text', { x: m.l - 6, y: Y(t) + 3.5, class: 'c-axis', 'text-anchor': 'end' }, svg).textContent = +t.toFixed(1);
  }
  const band = iw / bars.length;
  const bw = Math.max(1, Math.min(36, band - 2));
  const labelEvery = Math.ceil(bars.length / Math.max(1, Math.floor(iw / 56)));
  bars.forEach((b, i) => {
    const x = m.l + i * band + (band - bw) / 2;
    if (b.value > 0) s('path', { d: barPath(x, Y(b.value), bw, (b.value / max) * ih, 4), class: `c-bar ${b.cls || ''}` }, svg);
    if (i % labelEvery === 0) {
      s('text', { x: x + bw / 2, y: h - 6, class: 'c-axis', 'text-anchor': 'middle' }, svg).textContent = b.label;
    }
    const hit = s('rect', { x: m.l + i * band, y: m.t, width: band, height: ih, fill: 'transparent' }, svg);
    const show = () => placeTip(host, tip, x + bw / 2, Y(b.value), b.tip || `${b.label}: ${b.value}`);
    hit.addEventListener('pointerenter', show);
    hit.addEventListener('pointerdown', show);
    hit.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
  });
}

// Stacked bars: bars = [{ label, segments: [{ value, cls, tip }] }]. Segments stack bottom-up with a 2px gap
// (surface showing through); only the top segment gets rounded corners.
export function stackedBarChart(host, o) {
  const bars = (o.bars || []).filter((b) => b.segments.length);
  if (!bars.length) return empty(host, o.empty || 'No data yet');
  const { svg, tip, w, h } = prep(host, o.label);
  const m = { l: o.ml ?? 36, r: 10, t: 10, b: 22 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  if (iw < 20 || ih < 20) return;
  const max = niceMax(Math.max(o.minMax || 1, ...bars.map((b) => b.segments.reduce((t, sg) => t + sg.value, 0))));
  const Y = (v) => m.t + ih - (v / max) * ih;
  for (const t of [0, max / 2, max]) {
    s('line', { x1: m.l, x2: w - m.r, y1: Y(t), y2: Y(t), class: 'c-grid' }, svg);
    s('text', { x: m.l - 6, y: Y(t) + 3.5, class: 'c-axis', 'text-anchor': 'end' }, svg).textContent = o.fmtY ? o.fmtY(t) : +t.toFixed(1);
  }
  // Positioned mode (o.xMin/o.xMax + bar.x) shares an x-axis with a line chart above; otherwise bars fill evenly.
  const positioned = o.xMin != null && o.xMax != null;
  const X = (x) => m.l + ((x - o.xMin) / (o.xMax - o.xMin)) * iw;
  const band = positioned ? iw / (o.xMax - o.xMin) : iw / bars.length;
  const bw = Math.max(3, Math.min(34, band - 4));
  const labelEvery = Math.ceil(bars.length / Math.max(1, Math.floor(iw / 56)));
  const gap = 2;
  if (positioned && o.xLabel) {
    [[o.xMin, 'start'], [(o.xMin + o.xMax) / 2, 'middle'], [o.xMax, 'end']].forEach(([x, anchor]) => {
      s('text', { x: X(x), y: h - 6, class: 'c-axis', 'text-anchor': anchor }, svg).textContent = o.xLabel(x);
    });
  }
  bars.forEach((b, i) => {
    const x = positioned ? X(b.x) - bw / 2 : m.l + i * band + (band - bw) / 2;
    let base = 0;
    b.segments.forEach((sg, j) => {
      const top = j === b.segments.length - 1;
      const y0 = Y(base), y1 = Y(base + sg.value);
      const hgt = Math.max(1, y0 - y1 - (j > 0 ? gap : 0));
      const yTop = y0 - (j > 0 ? gap : 0) - hgt;
      const el = top
        ? s('path', { d: barPath(x, yTop, bw, hgt, 4), class: `c-bar ${sg.cls || ''}` }, svg)
        : s('rect', { x, y: yTop, width: bw, height: hgt, class: `c-bar ${sg.cls || ''}` }, svg);
      const show = () => placeTip(host, tip, x + bw / 2, yTop, sg.tip || '');
      el.addEventListener('pointerenter', show);
      el.addEventListener('pointerdown', show);
      el.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
      base += sg.value;
    });
    if (!positioned && i % labelEvery === 0) s('text', { x: x + bw / 2, y: h - 6, class: 'c-axis', 'text-anchor': 'middle' }, svg).textContent = b.label;
  });
}

// Calendar heatmap: one row per month (oldest at top, current month at the bottom),
// one column per day of the month (1-31). As many months as fit, up to 12.
export function heatmap(host, o) {
  const { svg, tip, w, h } = prep(host, o.label);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const left = 40, top = 18, gap = 2;
  const cw = Math.max(5, Math.floor((w - left) / 31) - gap);          // cell width from 31 day columns
  const months = clamp(Math.floor((h - top) / (30 + gap)), 1, 12);  // up to 12 months, rows tall enough for a time label
  const ch = clamp(Math.floor((h - top) / months) - gap, 8, 28);     // rows grow to fill the card
  const yearSpan = new Date(today.getFullYear(), today.getMonth() - months + 1, 1).getFullYear() !== today.getFullYear();

  // Day-number header: every day if there is room, otherwise 1, 5, 10, 15, 20, 25, 30.
  const every = cw >= 14 ? 1 : 5;
  for (let d = 1; d <= 31; d++) {
    if (every === 1 || d === 1 || d % 5 === 0) {
      s('text', { x: left + (d - 1) * (cw + gap) + cw / 2, y: 11, class: 'c-axis', 'text-anchor': 'middle' }, svg).textContent = d;
    }
  }

  for (let r = 0; r < months; r++) {
    const first = new Date(today.getFullYear(), today.getMonth() - (months - 1 - r), 1);
    const y = top + r * (ch + gap);
    const label = first.toLocaleDateString(undefined, yearSpan ? { month: 'short', year: '2-digit' } : { month: 'short' });
    s('text', { x: 0, y: y + ch * 0.75, class: 'c-axis' }, svg).textContent = label;
    const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(first.getFullYear(), first.getMonth(), day);
      if (d > today) break;
      const info = o.days.get(o.key(d));
      const min = info?.minutes || 0;
      const lvl = min === 0 ? 0 : min < 2 ? 1 : min < 5 ? 2 : min < 10 ? 3 : 4;
      const x = left + (day - 1) * (cw + gap);
      const rect = s('rect', { x, y, width: cw, height: ch, rx: Math.min(3, cw / 3), class: `h${lvl}` }, svg);
      // Practice time inside the cell: horizontal when there is room, vertical in narrow cells (phones).
      if (min > 0 && o.cellText) {
        const txt = o.cellText(info);
        const cx = x + cw / 2, cy = y + ch / 2;
        const cls = `c-cell${lvl >= 3 ? ' on-dark' : ''}`;
        if (cw >= 30) {
          const fs = Math.min(12, cw * 0.36);
          s('text', { x: cx, y: cy + fs * 0.35, class: cls, 'text-anchor': 'middle', style: `font-size:${fs}px` }, svg).textContent = txt;
        } else if (ch >= 20 && cw >= 7) {
          const fs = Math.min(11.5, cw - 1.5, ch * 0.42);
          s('text', { x: cx, y: cy + fs * 0.35, class: cls, 'text-anchor': 'middle', style: `font-size:${fs}px`, transform: `rotate(-90 ${cx} ${cy})` }, svg).textContent = txt;
        }
      }
      const show = () => placeTip(host, tip, x + cw / 2, y, o.tip(d, info));
      rect.addEventListener('pointerenter', show);
      rect.addEventListener('pointerdown', show);
      rect.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
    }
  }
}
