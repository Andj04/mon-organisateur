// Export du vision board en image PNG, dessinée sur l'appareil à partir des photos d'origine.
// Quatre dispositions, fidèles à celles de l'écran : Polaroïds, Collage, Liège et Mosaïque.
import { state } from './store.js';
import { imageBlob, legacyImage } from './images.js';
import { goalProgress, VISION_STYLE, VISION_LAYOUTS } from './life.js';

const W = 2400; // largeur de l'image
const M = 110; // marge extérieure
const HEAD = 250; // place du titre
const TITLE_FONT = '"Bricolage Grotesque", "Inter", system-ui, sans-serif';
const BODY_FONT = '"Inter", system-ui, sans-serif';
const { ROT, DX, DY, TAPE, PIN, PAPER } = VISION_STYLE;
const rad = (d) => (d * Math.PI) / 180;
const year = () => new Date().getFullYear();

function accent() {
  const css = getComputedStyle(document.documentElement);
  return (css.getPropertyValue('--goal-card') || css.getPropertyValue('--accent') || '#2f45ff').trim() || '#2f45ff';
}

async function loadImage(card) {
  try {
    if (card.imageId) {
      const blob = await imageBlob(card.imageId);
      if (blob) return await createImageBitmap(blob);
    }
    const old = legacyImage(card.image);
    if (old) return await createImageBitmap(await (await fetch(old)).blob());
  } catch { /* photo illisible : la carte est dessinée sans */ }
  return null;
}

// ---------- Outils de dessin ----------
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

function cover(ctx, img, x, y, w, h, r = 0) {
  ctx.save();
  rr(ctx, x, y, w, h, r);
  ctx.clip();
  if (img) {
    const s = Math.max(w / img.width, h / img.height);
    const iw = img.width * s;
    const ih = img.height * s;
    ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  } else {
    ctx.fillStyle = '#e9ebf2';
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

function wrap(ctx, text, maxW) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

function text(ctx, str, x, y, font, color, maxW, lineH, maxLines = 99) {
  ctx.font = font;
  ctx.fillStyle = color;
  let lines = wrap(ctx, str, maxW);
  if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] += '…'; }
  lines.forEach((l, i) => ctx.fillText(l, x, y + i * lineH));
  return lines.length * lineH;
}

function shadow(ctx, blur, dy, color = 'rgba(0,0,0,.55)') {
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = dy;
}
const noShadow = (ctx) => { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0; };

// Carte « cadre blanc » (Polaroïds et Liège), dessinée autour de son centre.
function frameCard(ctx, c, img, w, h, { paper = '#fff', pinColor = null } = {}) {
  const p = w * 0.055;
  const x = -w / 2;
  const y = -h / 2;
  const kind = c.kind;
  let bg = kind === 'phrase' ? paper : kind === 'objectif' ? accent() : '#fff';
  if (kind === 'mot' && pinColor) bg = '#fffdf5';
  shadow(ctx, 50, 24);
  rr(ctx, x, y, w, h, pinColor ? 6 : 30);
  ctx.fillStyle = bg;
  ctx.fill();
  noShadow(ctx);
  const top = pinColor ? p * 1.6 : p;
  if (kind === 'photo') {
    const capH = w * 0.2;
    cover(ctx, img, x + p, y + top, w - 2 * p, h - top - capH, pinColor ? 4 : 18);
    text(ctx, c.domain || '', x + p + 4, y + h - capH + w * 0.085, `700 ${Math.round(w * 0.062)}px ${BODY_FONT}`, '#10131c', w - 2 * p, w * 0.07, 1);
    text(ctx, c.caption || '', x + p + 4, y + h - capH + w * 0.15, `500 ${Math.round(w * 0.05)}px ${BODY_FONT}`, '#5a6072', w - 2 * p, w * 0.06, 1);
  } else if (kind === 'phrase') {
    const size = Math.round(w * 0.088);
    text(ctx, `« ${c.text} »`, x + p * 1.4, y + top + size * 1.6, `700 ${size}px ${TITLE_FONT}`, '#10131c', w - 2.8 * p, size * 1.22, 7);
    if (c.domain) text(ctx, c.domain, x + p * 1.4, y + h - p * 1.6, `500 ${Math.round(w * 0.05)}px ${BODY_FONT}`, '#5a6072', w, 0, 1);
  } else if (kind === 'mot') {
    text(ctx, `Mon mot pour ${year()}`, x + p * 1.4, y + top + w * 0.08, `500 ${Math.round(w * 0.05)}px ${BODY_FONT}`, '#5a6072', w, 0, 1);
    text(ctx, c.text, x + p * 1.4, y + h / 2 + w * 0.06, `800 ${Math.round(w * 0.14)}px ${TITLE_FONT}`, '#10131c', w - 2.8 * p, w * 0.15, 2);
  } else if (kind === 'objectif') {
    const g = state.goals.find((x2) => x2.id === c.goalId);
    text(ctx, 'Objectif lié', x + p * 1.4, y + top + w * 0.08, `500 ${Math.round(w * 0.05)}px ${BODY_FONT}`, 'rgba(255,255,255,.8)', w, 0, 1);
    text(ctx, g ? g.title : 'Objectif supprimé', x + p * 1.4, y + h / 2 - w * 0.02, `800 ${Math.round(w * 0.1)}px ${TITLE_FONT}`, '#fff', w - 2.8 * p, w * 0.11, 3);
    const pct = g ? goalProgress(g) : 0;
    rr(ctx, x + p * 1.4, y + h - p * 2.4, w - 2.8 * p, w * 0.03, 99); ctx.fillStyle = 'rgba(255,255,255,.3)'; ctx.fill();
    rr(ctx, x + p * 1.4, y + h - p * 2.4, (w - 2.8 * p) * pct, w * 0.03, 99); ctx.fillStyle = '#fff'; ctx.fill();
  }
  if (pinColor) {
    const r = w * 0.04;
    shadow(ctx, 10, 6, 'rgba(0,0,0,.5)');
    const grad = ctx.createRadialGradient(-r * 0.3, y + p * 0.8 - r * 0.3, r * 0.1, 0, y + p * 0.8, r);
    grad.addColorStop(0, 'rgba(255,255,255,.9)');
    grad.addColorStop(0.35, pinColor);
    grad.addColorStop(1, pinColor);
    ctx.beginPath(); ctx.arc(0, y + p * 0.8, r, 0, Math.PI * 2); ctx.fillStyle = grad; ctx.fill();
    noShadow(ctx);
  }
}

function tape(ctx, x, y, w, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rad(angle));
  shadow(ctx, 8, 3, 'rgba(0,0,0,.25)');
  ctx.fillStyle = 'rgba(255, 236, 170, .85)';
  ctx.fillRect(-w / 2, -w * 0.14, w, w * 0.28);
  ctx.restore();
  noShadow(ctx);
}

function title(ctx, dark = true) {
  ctx.textBaseline = 'alphabetic';
  text(ctx, 'L\'année que je construis', M, 150, `800 104px ${TITLE_FONT}`, dark ? '#fff' : '#10131c', W, 0, 1);
  text(ctx, String(year()), M + 4, 210, `600 40px ${BODY_FONT}`, dark ? 'rgba(255,255,255,.6)' : 'rgba(16,19,28,.6)', W, 0, 1);
}

// ---------- Dispositions ----------
function gridLayout(cards, cols = 4, gap = 70) {
  const cw = (W - 2 * M - (cols - 1) * gap) / cols;
  const ch = cw * 1.25;
  const rows = Math.ceil(cards.length / cols);
  return { cw, ch, height: HEAD + rows * (ch + gap) + M, pos: cards.map((_, i) => ({ x: M + (i % cols) * (cw + gap) + cw / 2, y: HEAD + Math.floor(i / cols) * (ch + gap) + ch / 2 })) };
}

function drawPolaroid(ctx, cards, imgs, L) {
  ctx.fillStyle = '#10131c';
  ctx.fillRect(0, 0, W, L.height);
  title(ctx);
  cards.forEach((c, i) => {
    ctx.save();
    ctx.translate(L.pos[i].x, L.pos[i].y);
    ctx.rotate(rad(ROT[i % ROT.length]));
    frameCard(ctx, c, imgs[i], L.cw, L.ch);
    ctx.restore();
  });
}

function drawCork(ctx, cards, imgs, L) {
  ctx.fillStyle = '#10131c';
  ctx.fillRect(0, 0, W, L.height);
  title(ctx);
  const bx = M * 0.5;
  const by = HEAD - 10;
  const bw = W - M;
  const bh = L.height - by - M * 0.4;
  rr(ctx, bx, by, bw, bh, 30); ctx.fillStyle = '#7a5230'; ctx.fill();
  rr(ctx, bx + 24, by + 24, bw - 48, bh - 48, 12); ctx.fillStyle = '#b5865a'; ctx.fill();
  // Grain du liège : points pseudo-aléatoires, toujours les mêmes.
  ctx.save();
  rr(ctx, bx + 24, by + 24, bw - 48, bh - 48, 12); ctx.clip();
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < (bw * bh) / 90; k++) {
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(60,30,10,.25)' : 'rgba(255,235,200,.14)';
    ctx.fillRect(bx + rnd() * bw, by + rnd() * bh, 2 + rnd() * 3, 2 + rnd() * 3);
  }
  ctx.restore();
  cards.forEach((c, i) => {
    ctx.save();
    ctx.translate(L.pos[i].x + DX[i % DX.length] * 2, L.pos[i].y + DY[i % DY.length] * 2);
    ctx.rotate(rad(ROT[i % ROT.length] * 2));
    frameCard(ctx, c, imgs[i], L.cw, L.ch, { paper: PAPER[i % PAPER.length], pinColor: PIN[i % PIN.length] });
    ctx.restore();
  });
}

function collageLayout(ctx, cards, imgs, cols = 4, gap = 60) {
  const cw = (W - 2 * M - (cols - 1) * gap) / cols;
  const heights = cards.map((c, i) => {
    if (c.kind === 'photo') return (imgs[i] ? cw * (imgs[i].height / imgs[i].width) : cw * 1.2) + (c.caption || c.domain ? cw * 0.2 : 0);
    if (c.kind === 'phrase') { ctx.font = `700 ${Math.round(cw * 0.09)}px ${TITLE_FONT}`; return Math.max(cw * 0.6, wrap(ctx, `« ${c.text} »`, cw * 0.84).length * cw * 0.11 + cw * 0.3); }
    return cw * 0.62;
  });
  const colY = Array(cols).fill(HEAD + 40);
  const pos = cards.map((_, i) => {
    const col = colY.indexOf(Math.min(...colY));
    const p = { x: M + col * (cw + gap), y: colY[col], h: heights[i] };
    colY[col] += heights[i] + gap;
    return p;
  });
  return { cw, pos, height: Math.max(...colY) + M };
}

function drawCollage(ctx, cards, imgs, L) {
  ctx.fillStyle = '#10131c';
  ctx.fillRect(0, 0, W, L.height);
  title(ctx);
  const cw = L.cw;
  cards.forEach((c, i) => {
    const { x, y, h } = L.pos[i];
    ctx.save();
    ctx.translate(x + cw / 2 + DX[i % DX.length] * 1.2, y + h / 2);
    ctx.rotate(rad(ROT[i % ROT.length] * 1.5));
    const left = -cw / 2;
    const top = -h / 2;
    if (c.kind === 'photo') {
      const labels = c.caption || c.domain;
      const ph = h - (labels ? cw * 0.2 : 0);
      shadow(ctx, 50, 26, 'rgba(0,0,0,.8)');
      ctx.fillStyle = '#000';
      ctx.fillRect(left, top, cw, ph);
      noShadow(ctx);
      cover(ctx, imgs[i], left, top, cw, ph, 6);
      tape(ctx, 0, top, cw * 0.38, TAPE[i % TAPE.length]);
      let ty = top + ph - cw * 0.04;
      for (const [str, bold] of [[c.domain, true], [c.caption, false]]) {
        if (!str) continue;
        ctx.font = `${bold ? 700 : 500} ${Math.round(cw * 0.055)}px ${BODY_FONT}`;
        const tw = Math.min(ctx.measureText(str).width, cw * 0.86) + cw * 0.08;
        ctx.save();
        ctx.translate(left + cw * 0.06, ty);
        ctx.rotate(rad(-TAPE[i % TAPE.length] * 0.6));
        shadow(ctx, 12, 6, 'rgba(0,0,0,.5)');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, tw, cw * 0.085);
        noShadow(ctx);
        text(ctx, str, cw * 0.04, cw * 0.062, ctx.font, '#10131c', cw * 0.86, 0, 1);
        ctx.restore();
        ty += cw * 0.1;
      }
    } else {
      const bg = c.kind === 'phrase' ? PAPER[i % PAPER.length] : c.kind === 'mot' ? accent() : c.kind === 'objectif' ? accent() : '#fff';
      shadow(ctx, 40, 20, 'rgba(0,0,0,.7)');
      ctx.fillStyle = bg;
      ctx.fillRect(left, top, cw, h);
      noShadow(ctx);
      const pad = cw * 0.08;
      if (c.kind === 'phrase') {
        const size = Math.round(cw * 0.09);
        text(ctx, `« ${c.text} »`, left + pad, top + pad + size, `700 ${size}px ${TITLE_FONT}`, '#10131c', cw - 2 * pad, size * 1.22, 9);
        if (c.domain) text(ctx, c.domain, left + pad, top + h - pad, `500 ${Math.round(cw * 0.05)}px ${BODY_FONT}`, '#5a6072', cw, 0, 1);
      } else if (c.kind === 'mot') {
        text(ctx, `Mon mot pour ${year()}`, left + pad, top + pad + cw * 0.05, `500 ${Math.round(cw * 0.05)}px ${BODY_FONT}`, 'rgba(255,255,255,.8)', cw, 0, 1);
        text(ctx, c.text, left + pad, top + h - pad, `800 ${Math.round(cw * 0.15)}px ${TITLE_FONT}`, '#fff', cw - 2 * pad, 0, 1);
      } else {
        const g = state.goals.find((x2) => x2.id === c.goalId);
        text(ctx, 'Objectif lié', left + pad, top + pad + cw * 0.05, `500 ${Math.round(cw * 0.05)}px ${BODY_FONT}`, 'rgba(255,255,255,.8)', cw, 0, 1);
        text(ctx, g ? g.title : 'Objectif supprimé', left + pad, top + pad + cw * 0.18, `800 ${Math.round(cw * 0.09)}px ${TITLE_FONT}`, '#fff', cw - 2 * pad, cw * 0.1, 3);
      }
    }
    ctx.restore();
  });
}

function mosaicLayout(cards, cols = 4, gap = 24) {
  const u = (W - 2 * M - (cols - 1) * gap) / cols;
  const grid = [];
  const free = (r, c, w, h) => {
    if (c + w > cols) return false;
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) if (grid[y]?.[x]) return false;
    return true;
  };
  const pos = cards.map((card, i) => {
    let [w, h] = i % 7 === 0 ? [2, 2] : i % 7 === 3 ? [2, 1] : i % 7 === 5 ? [1, 2] : [1, 1];
    if (card.kind === 'phrase') [w, h] = [2, 1];
    for (let r = 0; ; r++) {
      for (let c = 0; c < cols; c++) {
        if (free(r, c, w, h)) {
          for (let y = r; y < r + h; y++) { grid[y] = grid[y] || []; for (let x = c; x < c + w; x++) grid[y][x] = 1; }
          return { x: M + c * (u + gap), y: HEAD + r * (u + gap), w: w * u + (w - 1) * gap, h: h * u + (h - 1) * gap };
        }
      }
    }
  });
  return { pos, height: HEAD + grid.length * (u + gap) + M - gap };
}

function drawMosaic(ctx, cards, imgs, L) {
  ctx.fillStyle = '#10131c';
  ctx.fillRect(0, 0, W, L.height);
  title(ctx);
  cards.forEach((c, i) => {
    const { x, y, w, h } = L.pos[i];
    const pad = 34;
    if (c.kind === 'photo') {
      cover(ctx, imgs[i], x, y, w, h, 32);
      ctx.save();
      rr(ctx, x, y, w, h, 32); ctx.clip();
      const g = ctx.createLinearGradient(0, y + h * 0.45, 0, y + h);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,.72)');
      ctx.fillStyle = g;
      ctx.fillRect(x, y + h * 0.45, w, h * 0.55);
      ctx.restore();
      if (c.domain) text(ctx, c.domain, x + pad, y + h - pad - (c.caption ? 42 : 0), `700 38px ${BODY_FONT}`, '#fff', w - 2 * pad, 0, 1);
      if (c.caption) text(ctx, c.caption, x + pad, y + h - pad, `500 30px ${BODY_FONT}`, 'rgba(255,255,255,.88)', w - 2 * pad, 0, 1);
      return;
    }
    const bg = c.kind === 'phrase' ? PAPER[i % PAPER.length] : accent();
    rr(ctx, x, y, w, h, 32); ctx.fillStyle = bg; ctx.fill();
    if (c.kind === 'phrase') {
      const size = Math.min(64, Math.round(w / 14));
      ctx.font = `700 ${size}px ${TITLE_FONT}`;
      const lines = Math.min(5, wrap(ctx, `« ${c.text} »`, w - 2 * pad).length);
      text(ctx, `« ${c.text} »`, x + pad, y + h / 2 - ((lines - 1) * size * 1.2) / 2 + size * 0.35, ctx.font, '#10131c', w - 2 * pad, size * 1.2, 5);
      if (c.domain) text(ctx, c.domain, x + pad, y + h - pad, `500 28px ${BODY_FONT}`, '#5a6072', w, 0, 1);
    } else if (c.kind === 'mot') {
      text(ctx, `Mon mot pour ${year()}`, x + pad, y + pad + 30, `500 28px ${BODY_FONT}`, 'rgba(255,255,255,.8)', w, 0, 1);
      text(ctx, c.text, x + pad, y + h / 2 + 40, `800 ${Math.round(Math.min(w, h) / 4)}px ${TITLE_FONT}`, '#fff', w - 2 * pad, 0, 1);
    } else {
      const g = state.goals.find((x2) => x2.id === c.goalId);
      text(ctx, 'Objectif lié', x + pad, y + pad + 30, `500 28px ${BODY_FONT}`, 'rgba(255,255,255,.8)', w, 0, 1);
      text(ctx, g ? g.title : 'Objectif supprimé', x + pad, y + pad + 100, `800 48px ${TITLE_FONT}`, '#fff', w - 2 * pad, 56, 3);
      const pct = g ? goalProgress(g) : 0;
      rr(ctx, x + pad, y + h - pad - 14, w - 2 * pad, 14, 99); ctx.fillStyle = 'rgba(255,255,255,.3)'; ctx.fill();
      rr(ctx, x + pad, y + h - pad - 14, (w - 2 * pad) * pct, 14, 99); ctx.fillStyle = '#fff'; ctx.fill();
    }
  });
}

// Dessine le vision board et renvoie l'image PNG (Blob).
export async function renderVisionPNG(layout = state.shared.prefs.visionLayout || 'polaroid') {
  if (!VISION_LAYOUTS.some(([k]) => k === layout)) layout = 'polaroid';
  const cards = [...state.vision].sort((a, b) => (a.order ?? a.createdAt ?? 0) - (b.order ?? b.createdAt ?? 0));
  if (!cards.length) throw new Error('Ton vision board est vide : ajoute d\'abord des cartes.');
  await Promise.all([document.fonts?.load(`800 100px ${TITLE_FONT}`), document.fonts?.load(`500 30px ${BODY_FONT}`)].map((p) => p?.catch(() => {})));
  const imgs = await Promise.all(cards.map((c) => (c.kind === 'photo' ? loadImage(c) : null)));
  const measure = document.createElement('canvas').getContext('2d');
  const L = layout === 'collage' ? collageLayout(measure, cards, imgs)
    : layout === 'mosaique' ? mosaicLayout(cards)
      : gridLayout(cards, 4, layout === 'liege' ? 90 : 70);
  if (layout === 'liege') { L.pos.forEach((p) => { p.y += 70; }); L.height += 90; } // place pour le cadre en bois
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = Math.min(Math.ceil(L.height), 16000); // limite des navigateurs
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  if (layout === 'collage') drawCollage(ctx, cards, imgs, L);
  else if (layout === 'mosaique') drawMosaic(ctx, cards, imgs, L);
  else if (layout === 'liege') drawCork(ctx, cards, imgs, L);
  else drawPolaroid(ctx, cards, imgs, L);
  imgs.forEach((im) => im?.close?.());
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('L\'image n\'a pas pu être créée.'))), 'image/png'));
}

export async function downloadVisionPNG(layout) {
  const blob = await renderVisionPNG(layout);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `vision-board-${year()}-${layout || state.shared.prefs.visionLayout || 'polaroid'}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return blob;
}
