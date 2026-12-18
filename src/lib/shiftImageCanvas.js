// Draws the shareable shift image straight onto a <canvas> (no DOM
// screenshot), so it's crisp and identical on every device.
//
// Layout, top to bottom: a header band in the shift's color with the date,
// the shift and its entry / exit times; then the departments as white cards.
// Cards sit two per row, each placed in the shorter column (masonry) so the
// picture stays compact; a lone department, or a big one, gets the full width
// with its people in two columns. Every person shows their entry–exit time
// beside the name (filled in the shift color when it's their own hours) and
// their comment underneath.
//
// Everything is drawn twice: first on a 1×1 canvas to learn the height, then
// for real on a canvas exactly that tall.

import { workerName, sortByName } from './workers';

const W = 1080; // output width in px — WhatsApp-friendly
const M = 48; // page margin
const CW = W - M * 2;
const GAP = 24; // between cards
const PAD = 30; // inside cards
const BIG_DEPT = 9; // more people than this → full-width card

const PAGE = '#f4f5f8';
const CARD = '#ffffff';
const LINE = '#e7e9f0';
const INK = '#151722';
const INK2 = '#535a6e';

// Shift tones as in the app (--morning, --morning-soft, …) plus a deep shade
// for the header gradient.
const TONES = {
  morning: { tone: '#d99400', soft: '#fff4d6', strong: '#8a5d00', deep: '#6e4a00' },
  afternoon: { tone: '#ea6a2b', soft: '#ffece2', strong: '#a5431a', deep: '#7f3112' },
  night: { tone: '#3e63dd', soft: '#e8eeff', strong: '#2a45a8', deep: '#1d3180' },
  friday: { tone: '#c2389d', soft: '#fbe7f5', strong: '#8d2571', deep: '#6b1b55' },
  day: { tone: '#5b4ff5', soft: '#eeedff', strong: '#3b30c4', deep: '#2a2196' },
};

// Icons as vector paths (lucide, 24×24) — drawn, so they look the same everywhere.
const ICONS = {
  morning: ['M12 2v8', 'm4.93 10.93 1.41 1.41', 'M2 18h2', 'M20 18h2', 'm19.07 10.93-1.41 1.41', 'M22 22H2', 'm8 6 4-4 4 4', 'M16 18a4 4 0 0 0-8 0'],
  afternoon: ['M12 10V2', 'm4.93 10.93 1.41 1.41', 'M2 18h2', 'M20 18h2', 'm19.07 10.93-1.41 1.41', 'M22 22H2', 'm16 6-4 4-4-4', 'M16 18a4 4 0 0 0-8 0'],
  night: ['M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z'],
  friday: ['M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z'],
  day: ['M8 2v4', 'M16 2v4', 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M3 10h18'],
};

function drawIcon(ctx, name, x, y, size, color, width = 2.2) {
  const paths = ICONS[name] || ICONS.morning;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of paths) ctx.stroke(new Path2D(d));
  ctx.restore();
}

function initialsFor(name) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) return parts[parts.length - 1];
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// Direction of a piece of user text, from its first letter (a Hebrew or
// Arabic name in an English image, or the other way round, keeps its
// punctuation on the right side).
function dirOf(str) {
  const m = String(str).match(/[A-Za-z\u00C0-\u024F\u0590-\u05FF\u0600-\u06FF]/);
  return m && /[\u0590-\u05FF\u0600-\u06FF]/.test(m[0]) ? 'rtl' : 'ltr';
}

function ellipsize(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s}…`;
}

async function loadFonts(families) {
  if (!document.fonts || !document.fonts.load) return;
  const specs = [];
  for (const f of families) specs.push(`800 88px "${f}"`, `700 40px "${f}"`, `600 32px "${f}"`, `400 32px "${f}"`, `italic 400 32px "${f}"`);
  await Promise.all(specs.map((s) => document.fonts.load(s).catch(() => null)));
}

// Departments of a shift, in configured order, each with its roles (priority
// order) and the people in each role, with their hours and comment.
function deptsOf(shift, { departments, workers, roles, getDeptLabel, hours }) {
  const sortedRoles = [...roles].sort((a, b) => a.priority - b.priority);
  return Object.keys(shift.assignments || {})
    .map((deptId) => {
      const da = shift.assignments[deptId] || {};
      const d = departments.find((x) => x.id === deptId);
      const roleRows = sortedRoles
        .map((role) => ({
          name: role.name,
          people: sortByName(workers, da[role.id] || []).map((wid) => {
            const wt = (shift.workerTimes || {})[`${deptId}::${wid}`];
            const start = (wt && wt.start) || hours.start;
            const end = (wt && wt.end) || hours.end;
            return {
              name: workerName(workers, wid),
              time: start && end ? `${start}–${end}` : '',
              own: !!(start && end && (start !== hours.start || end !== hours.end)),
              note: String((shift.workerNotes || {})[`${deptId}::${wid}`] || '').trim(),
            };
          }),
        }))
        .filter((r) => r.people.length > 0);
      return {
        priority: d ? d.priority : 999,
        name: (shift.deptNames && shift.deptNames[deptId]) || (d ? getDeptLabel(d) : '?'),
        roles: roleRows,
        count: roleRows.reduce((n, r) => n + r.people.length, 0),
      };
    })
    .filter((d) => d.count > 0)
    .sort((a, b) => a.priority - b.priority);
}

/**
 * @param sections   [{ shift, label, tone, hours: { start, end } }]
 * @param heroTone   header color for a whole-day image ('day')
 * @param dateTitle  e.g. "18 December 2026";  dayLine e.g. "Friday"
 * @param labels     { entry, exit }
 * @returns {Promise<Blob>} PNG
 */
export async function renderShareImage({ sections, departments, workers, roles, getDeptLabel, dateTitle, dayLine, labels, heroTone, appName, rtl }) {
  const head = rtl ? '"Heebo", "Plus Jakarta Sans", sans-serif' : '"Plus Jakarta Sans", "Heebo", sans-serif';
  const body = rtl ? '"Heebo", "Inter", sans-serif' : '"Inter", "Heebo", sans-serif';
  await loadFonts(['Heebo', 'Plus Jakarta Sans', 'Inter']);

  const secs = sections
    .map((sec) => ({ ...sec, pal: TONES[sec.tone] || TONES.morning, depts: deptsOf(sec.shift, { departments, workers, roles, getDeptLabel, hours: sec.hours || {} }) }))
    .filter((sec) => sec.depts.length > 0);
  const single = secs.length === 1;
  const hero = (single ? secs[0].pal : TONES[heroTone]) || TONES.day;

  const X = (x, w = 0) => (rtl ? W - x - w : x); // mirror for Hebrew
  const caps = (s) => (rtl ? s : s.toUpperCase());

  const F = {
    day: `700 24px ${body}`,
    date: `800 70px ${head}`,
    brand: `700 22px ${head}`,
    shift: `800 44px ${head}`,
    tLabel: `700 17px ${body}`,
    time: `800 42px ${body}`,
    secShift: `800 34px ${head}`,
    secTime: `600 28px ${body}`,
    dept: `800 32px ${head}`,
    count: `800 22px ${body}`,
    role: `800 18px ${body}`,
    initials: `800 16px ${body}`,
    name: `600 27px ${body}`,
    chip: `700 20px ${body}`,
    note: `italic 400 21px ${body}`,
  };

  // One full drawing pass; returns the height used.
  const paint = (ctx) => {
    ctx.direction = rtl ? 'rtl' : 'ltr';
    const spaced = (px) => { if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`; };
    const measure = (str, font, ls = 0) => {
      ctx.save();
      ctx.font = font;
      spaced(ls);
      const w = ctx.measureText(str).width;
      ctx.restore();
      return w;
    };
    // side 'start' anchors the text's start at x (in reading direction),
    // 'end' anchors its end at x, 'center' centers it on x.
    // auto: the text's own direction (for names, departments and comments).
    const text = (str, x, y, { font, color = INK, side = 'start', ls = 0, ltr = false, auto = false, max } = {}) => {
      ctx.save();
      ctx.font = font;
      spaced(ls);
      ctx.fillStyle = color;
      ctx.textBaseline = 'alphabetic';
      if (ltr) ctx.direction = 'ltr';
      else if (auto) ctx.direction = dirOf(str);
      ctx.textAlign = side === 'center' ? 'center' : (side === 'start') !== rtl ? 'left' : 'right';
      ctx.fillText(max ? ellipsize(ctx, str, max) : str, X(x), y);
      ctx.restore();
    };
    const box = (x, y, w, h, r, fill) => { roundRect(ctx, X(x, w), y, w, h, r); ctx.fillStyle = fill; ctx.fill(); };
    const icon = (name, x, y, size, color, lw) => drawIcon(ctx, name, X(x, size), y, size, color, lw);
    const wrap = (str, font, width, max = 3) => {
      const words = str.split(/\s+/);
      const lines = [];
      let cur = '';
      for (const w of words) {
        const next = cur ? `${cur} ${w}` : w;
        if (measure(next, font) <= width || !cur) cur = next;
        else { lines.push(cur); cur = w; }
      }
      if (cur) lines.push(cur);
      if (lines.length > max) lines.splice(max - 1, lines.length, lines.slice(max - 1).join(' '));
      return lines;
    };

    ctx.fillStyle = PAGE;
    ctx.fillRect(0, 0, W, ctx.canvas.height);

    // ── Header band ──
    let y = M;
    const HP = 44;
    const HH = HP + 24 + 22 + 64 + (single ? 30 + 2 + 98 : 0) + HP;
    ctx.save();
    roundRect(ctx, M, y, CW, HH, 40);
    const g = ctx.createLinearGradient(X(M), y, X(M + CW), y + HH);
    g.addColorStop(0, hero.deep);
    g.addColorStop(1, hero.tone);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.clip();
    // Soft circles for depth.
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.arc(X(M + CW - 70), y + 30, 210, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(X(M + CW - 300), y + HH + 60, 150, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    let hy = y + HP;
    text(caps(dayLine), M + HP, hy + 22, { font: F.day, color: 'rgba(255,255,255,0.8)', ls: rtl ? 0 : 5 });
    text(caps(appName), M + CW - HP, hy + 22, { font: F.brand, color: 'rgba(255,255,255,0.6)', side: 'end', ls: rtl ? 0 : 4 });
    hy += 24 + 22;
    let dateFont = F.date;
    for (let s = 70; s > 44 && measure(dateTitle, dateFont) > CW - HP * 2; s -= 4) dateFont = `800 ${s}px ${head}`;
    text(dateTitle, M + HP, hy + 58, { font: dateFont, color: '#ffffff' });
    hy += 64;

    if (single) {
      const sec = secs[0];
      hy += 30;
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(X(M + HP, CW - HP * 2), hy, CW - HP * 2, 2);
      hy += 2;
      // Shift chip: icon + name
      const { start, end } = sec.hours || {};
      const timesW = start && end ? measure(start, F.time) + measure(end, F.time) + 60 : 0;
      const nameMax = CW - HP * 2 - timesW - 24 - 40 - 14 - 30 - 24;
      const nameW = Math.min(measure(sec.label, F.shift), nameMax);
      const chipW = 24 + 40 + 14 + nameW + 30;
      box(M + HP, hy + 26, chipW, 72, 36, 'rgba(255,255,255,0.16)');
      icon(sec.tone, M + HP + 24, hy + 42, 40, '#ffffff', 2.4);
      text(sec.label, M + HP + 24 + 40 + 14, hy + 77, { font: F.shift, color: '#ffffff', max: nameMax });
      if (start && end) {
        const exitEnd = M + CW - HP;
        const entryEnd = exitEnd - measure(end, F.time) - 60;
        [[labels.entry, start, entryEnd], [labels.exit, end, exitEnd]].forEach(([lab, val, at]) => {
          text(caps(lab), at, hy + 44, { font: F.tLabel, color: 'rgba(255,255,255,0.72)', side: 'end', ls: rtl ? 0 : 3 });
          text(val, at, hy + 90, { font: F.time, color: '#ffffff', side: 'end', ltr: true });
        });
        // A short dash between entry and exit.
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fillRect(X(entryEnd + 22, 16), hy + 76, 16, 3);
      }
    }
    y += HH + 28;

    // ── One department card; returns its height ──
    // dry: only measure. minH: stretch the card to at least this height.
    const deptCard = (d, x, top, w, pal, { dry = false, minH = 0 } = {}) => {
      const inner = w - PAD * 2;
      const pcols = inner >= 800 ? 2 : 1;
      const colGap = 32;
      const colW = (inner - colGap * (pcols - 1)) / pcols;
      const countText = String(d.count);
      const countW = measure(countText, F.count) + 30;

      // Lay out first: role headings and people cells with their positions.
      let cy = top + 6 + PAD + 44 + 14;
      const items = [];
      d.roles.forEach((r, ri) => {
        if (ri > 0) cy += 14;
        items.push({ role: r.name, y: cy });
        cy += 30;
        for (let i = 0; i < r.people.length; i += pcols) {
          const row = r.people.slice(i, i + pcols);
          let rowH = 58;
          const rowY = cy;
          row.forEach((p, k) => {
            const cx = x + PAD + k * (colW + colGap);
            const chipW = p.time ? measure(p.time, F.chip) + 26 : 0;
            const noteLines = p.note ? wrap(p.note, F.note, colW - 60) : [];
            rowH = Math.max(rowH, 58 + noteLines.length * 28 + (noteLines.length ? 6 : 0));
            items.push({ p, cx, y: rowY, chipW, noteLines });
          });
          cy += rowH;
        }
      });
      const h = Math.max(cy + PAD - 10 - top, minH);
      if (dry) return h;

      // Card, accent strip, header
      ctx.save();
      ctx.shadowColor = 'rgba(20, 24, 45, 0.08)';
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 6;
      box(x, top, w, h, 28, CARD);
      ctx.restore();
      roundRect(ctx, X(x, w), top, w, h, 28);
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.save();
      roundRect(ctx, X(x, w), top, w, h, 28);
      ctx.clip();
      ctx.fillStyle = pal.tone;
      ctx.fillRect(X(x, w), top, w, 6);
      ctx.restore();

      const hy2 = top + 6 + PAD;
      text(d.name, x + PAD, hy2 + 32, { font: F.dept, max: inner - countW - 16, auto: true });
      box(x + w - PAD - countW, hy2 + 6, countW, 36, 18, pal.soft);
      text(countText, x + w - PAD - countW / 2, hy2 + 32, { font: F.count, color: pal.strong, side: 'center' });

      for (const it of items) {
        if (it.role) {
          text(caps(it.role), x + PAD, it.y + 20, { font: F.role, color: pal.strong, ls: rtl ? 0 : 3, max: inner, auto: true });
          continue;
        }
        const { p, cx, y: ry, chipW, noteLines } = it;
        const nameX = cx + 60;
        // Initials
        ctx.beginPath();
        ctx.arc(X(cx + 23), ry + 27, 23, 0, Math.PI * 2);
        ctx.fillStyle = pal.soft;
        ctx.fill();
        text(initialsFor(p.name), cx + 23, ry + 33, { font: F.initials, color: pal.strong, side: 'center' });
        text(p.name, nameX, ry + 37, { font: F.name, max: colW - 60 - chipW - 12, auto: true });
        if (p.time) {
          const chipX = cx + colW - chipW;
          box(chipX, ry + 10, chipW, 36, 18, p.own ? pal.tone : PAGE);
          text(p.time, chipX + chipW / 2, ry + 35, { font: F.chip, color: p.own ? '#ffffff' : INK2, side: 'center', ltr: true });
        }
        noteLines.forEach((line, li) => {
          text(line, nameX, ry + 37 + 28 * (li + 1), { font: F.note, color: INK2, max: colW - 60, auto: true });
        });
      }
      return h;
    };

    // ── Shifts ──
    secs.forEach((sec, si) => {
      if (si > 0) y += 16;
      if (!single) {
        // Section heading: colored pill + hours
        const lw = measure(sec.label, F.secShift);
        const pw = 22 + 34 + 12 + lw + 28;
        box(M, y, pw, 64, 32, sec.pal.soft);
        icon(sec.tone, M + 22, y + 15, 34, sec.pal.tone, 2.4);
        text(sec.label, M + 22 + 34 + 12, y + 44, { font: F.secShift, color: sec.pal.strong });
        const { start, end } = sec.hours || {};
        if (start && end) text(`${start} – ${end}`, M + CW, y + 43, { font: F.secTime, color: INK2, side: 'end', ltr: true });
        y += 64 + 20;
      }

      // Small departments two per row, each into the shorter column, and the
      // last card of each column stretched so both end level; big ones (or a
      // lone one) then follow at full width.
      const halfW = (CW - GAP) / 2;
      let halves = sec.depts.filter((d) => d.count <= BIG_DEPT);
      let wides = sec.depts.filter((d) => d.count > BIG_DEPT);
      if (halves.length === 1) { wides = sec.depts; halves = []; }
      const cols = [y, y];
      const placed = [];
      halves.forEach((d) => {
        const c = cols[0] <= cols[1] ? 0 : 1;
        const h = deptCard(d, 0, 0, halfW, sec.pal, { dry: true });
        placed.push({ d, c, top: cols[c], h });
        cols[c] += h + GAP;
      });
      const bottom = Math.max(cols[0], cols[1]);
      [0, 1].forEach((c) => {
        const mine = placed.filter((pl) => pl.c === c);
        if (mine.length) { const last = mine[mine.length - 1]; last.h = bottom - GAP - last.top; }
      });
      placed.forEach((pl) => deptCard(pl.d, M + pl.c * (halfW + GAP), pl.top, halfW, sec.pal, { minH: pl.h }));
      let top = placed.length ? bottom : y;
      wides.forEach((d) => { top += deptCard(d, M, top, CW, sec.pal) + GAP; });
      cols[0] = top;
      cols[1] = top;
      y = Math.max(cols[0], cols[1]) - GAP + 16;
    });

    return y + M - 16;
  };

  const probe = document.createElement('canvas');
  probe.width = 1;
  probe.height = 1;
  const H = Math.ceil(paint(probe.getContext('2d')));

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  paint(canvas.getContext('2d'));

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}
