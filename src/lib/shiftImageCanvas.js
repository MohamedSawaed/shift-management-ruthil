// Draws the shareable shift image straight onto a <canvas> (no DOM
// screenshot), so it's crisp and identical on every device.
//
// The look is a printed roster: black on white, no colors, no cards. From the
// top: the date, then each shift with its entry and exit times, then its
// departments with their roles and people: one person per row, their
// comment beside the name and their entry–exit time at the end of the row.

import { workerName, sortByName } from './workers';

const W = 1080; // output width in px — WhatsApp-friendly
const INK = '#000000';
const INK2 = '#555555';
const INK3 = '#8c8c8c';
const RULE = '#d9d9d9';
const PAPER = '#ffffff';

const M = 88; // page margin
const CW = W - M * 2; // content width

function ellipsize(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s}…`;
}

async function loadFonts(families) {
  if (!document.fonts || !document.fonts.load) return;
  const specs = [];
  for (const f of families) specs.push(`800 88px "${f}"`, `700 40px "${f}"`, `600 32px "${f}"`, `400 32px "${f}"`);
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
            const note = String((shift.workerNotes || {})[`${deptId}::${wid}`] || '').trim();
            return { name: workerName(workers, wid), time: start && end ? `${start}–${end}` : '', note };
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
 * @param sections [{ shift, label, hours: { start, end } }]
 * @param dateTitle  big date line, e.g. "18 December 2026"
 * @param dayLine    small line above it, e.g. "Friday"
 * @param labels     { entry, exit }
 * @returns {Promise<Blob>} PNG
 */
export async function renderShareImage({ sections, departments, workers, roles, getDeptLabel, dateTitle, dayLine, labels, appName, rtl }) {
  const head = rtl ? '"Heebo", "Plus Jakarta Sans", sans-serif' : '"Plus Jakarta Sans", "Heebo", sans-serif';
  const body = rtl ? '"Heebo", "Inter", sans-serif' : '"Inter", "Heebo", sans-serif';
  await loadFonts(['Heebo', 'Plus Jakarta Sans', 'Inter']);

  const secs = sections
    .map((sec) => ({ ...sec, depts: deptsOf(sec.shift, { departments, workers, roles, getDeptLabel, hours: sec.hours || {} }) }))
    .filter((sec) => sec.depts.length > 0);

  // Lay everything out as draw steps first, so the canvas can be made exactly
  // as tall as the content.
  const probe = document.createElement('canvas').getContext('2d');
  const ops = [];
  const X = (x, w = 0) => (rtl ? W - x - w : x); // mirror for Hebrew
  const align = (side) => (rtl ? (side === 'left' ? 'right' : 'left') : side);
  const spaced = (ctx, px) => { if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`; };
  const caps = (s) => (rtl ? s : s.toUpperCase());

  const text = (str, x, y, { font, color = INK, side = 'left', ls = 0, ltr = false, max } = {}) => {
    ops.push((ctx) => {
      ctx.save();
      ctx.font = font;
      spaced(ctx, ls);
      ctx.fillStyle = color;
      ctx.textBaseline = 'alphabetic';
      if (ltr) ctx.direction = 'ltr';
      ctx.textAlign = align(side);
      ctx.fillText(max ? ellipsize(ctx, str, max) : str, side === 'center' ? W / 2 : X(x), y);
      ctx.restore();
    });
  };
  const rule = (y, h = 2, color = INK, x = M, w = CW) => ops.push((ctx) => { ctx.fillStyle = color; ctx.fillRect(X(x, w), y, w, h); });
  const measure = (str, font, ls = 0) => { probe.font = font; spaced(probe, ls); return probe.measureText(str).width; };

  let y = M + 10;

  // ── Date ──
  const F_DAY = `600 28px ${body}`;
  const F_DATE = `800 76px ${head}`;
  text(caps(dayLine), M, y + 28, { font: F_DAY, color: INK2, ls: rtl ? 0 : 6 });
  y += 28 + 26;
  let dateFont = F_DATE;
  for (let s = 76; s > 48 && measure(dateTitle, dateFont) > CW; s -= 4) dateFont = `800 ${s}px ${head}`;
  text(dateTitle, M, y + 70, { font: dateFont });
  y += 70 + 44;
  rule(y, 4);
  y += 4;

  // ── Shifts ──
  const F_SHIFT = `800 52px ${head}`;
  const F_TLABEL = `600 20px ${body}`;
  const F_TIME = `700 40px ${body}`;
  const F_DEPT = `800 30px ${head}`;
  const F_COUNT = `600 24px ${body}`;
  const F_ROLE = `600 21px ${body}`;
  const F_NAME = `500 32px ${body}`;
  const F_TIME_ROW = `500 28px ${body}`;
  const F_NOTE = `italic 400 26px ${body}`;

  // Split a comment into at most `max` lines of `width` px.
  const wrap = (str, font, width, max = 2) => {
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

  secs.forEach((sec) => {
    y += 64;
    // Shift name, and entry / exit on the other side.
    text(sec.label, M, y + 48, { font: F_SHIFT, max: CW * 0.5 });
    const { start, end } = sec.hours || {};
    if (start && end) {
      const tw = Math.max(measure(start, F_TIME), measure(caps(labels.entry), F_TLABEL, 3));
      const ew = Math.max(measure(end, F_TIME), measure(caps(labels.exit), F_TLABEL, 3));
      const gap = 48;
      const exitX = M + CW - ew;
      const entryX = exitX - gap - tw;
      [[labels.entry, start, entryX, tw], [labels.exit, end, exitX, ew]].forEach(([lab, val, x, w]) => {
        // Right-align each pair inside its slot so the times line up.
        text(caps(lab), x + w, y + 4, { font: F_TLABEL, color: INK3, side: 'right', ls: rtl ? 0 : 3 });
        text(val, x + w, y + 50, { font: F_TIME, side: 'right', ltr: true });
      });
    }
    y += 50 + 36;
    rule(y, 2);

    sec.depts.forEach((d) => {
      y += 52;
      text(caps(d.name), M, y + 30, { font: F_DEPT, ls: rtl ? 0 : 2, max: CW - 120 });
      text(String(d.count), M + CW, y + 30, { font: F_COUNT, color: INK3, side: 'right' });
      y += 30 + 22;
      rule(y, 1, RULE);
      y += 1;

      d.roles.forEach((r) => {
        y += 30;
        text(caps(r.name), M, y + 21, { font: F_ROLE, color: INK3, ls: rtl ? 0 : 3 });
        y += 21 + 14;
        r.people.forEach((p, k) => {
          if (k > 0) rule(y, 1, '#efefef', M + 22, CW - 22);
          const rowY = y;
          const NAME_X = M + 22;
          const timeW = p.time ? measure(p.time, F_TIME_ROW) + 32 : 0;
          const nameMax = CW - 22 - timeW;
          const nameW = Math.min(measure(p.name, F_NAME), nameMax);
          ops.push((ctx) => { ctx.fillStyle = INK; ctx.fillRect(X(M, 0) - (rtl ? 6 : 0), rowY + 25, 6, 6); });
          text(p.name, NAME_X, rowY + 40, { font: F_NAME, max: nameMax });
          if (p.time) text(p.time, M + CW, rowY + 40, { font: F_TIME_ROW, color: INK2, side: 'right', ltr: true });
          let h = 60;
          if (p.note) {
            // Beside the name when it fits, otherwise on its own line(s) below.
            const besideX = NAME_X + nameW + 20;
            const besideW = M + CW - timeW - besideX;
            if (measure(p.note, F_NOTE) <= besideW) {
              text(p.note, besideX, rowY + 40, { font: F_NOTE, color: INK2 });
            } else {
              wrap(p.note, F_NOTE, CW - 22 - timeW).forEach((line, li) => {
                text(line, NAME_X, rowY + 40 + 38 * (li + 1), { font: F_NOTE, color: INK2, max: CW - 22 - timeW });
                h += 38;
              });
              h += 6;
            }
          }
          y += h;
        });
      });
    });
    y += 12;
  });

  // ── Footer ──
  y += 56;
  rule(y, 1, RULE);
  y += 1 + 48;
  text(caps(appName), 0, y + 20, { font: `700 20px ${head}`, color: INK3, side: 'center', ls: rtl ? 0 : 6 });
  const H = Math.ceil(y + 20 + M * 0.7);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  for (const op of ops) op(ctx);

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}
