// The map: camera, drawing revealed sheets / the survey of unrevealed ones /
// frames / labels, the tooltip, and pointer, wheel and button input.

import { H, W, tileKey } from '../core/frame.js';
import { fmtPop } from '../core/util.js';
import { cultureCss, polityCss, FOCUS_FADE, FOCUS_ALPHA } from '../render.js';
import { $, cssVar, esc, signed, spanYears, speciesTag, surveyFacts } from './app.js';
import { CH, MAX_LOD, SIDE, createSurveyLayer, lodFor } from './survey.js';

// Theme colours, read once per frame rather than once per sheet.
let cssMemo = new Map();
function css(name) {
  let v = cssMemo.get(name);
  if (v === undefined) { v = cssVar(name); cssMemo.set(name, v); }
  return v;
}

// Zoom: a sheet is drawn `scale` pixels wide. Close up, each sheet gets its
// frame, name and "+" marker; further out the map is a survey of the plane,
// with revealed sheets as small lights on it, down to MIN_SCALE (tens of
// thousands of sheets across the screen).
const MIN_SCALE = 0.02, MAX_SCALE = 4000;
const NEAR = 24;          // from here in, sheets are drawn one by one with frames
const REVEAL_CLICK = 60;  // from here in, a click on a "+" sheet reveals it

// The map camera: which part of Big Earth is on screen. Positions are in
// sheet units; a sheet is drawn `scale` pixels wide and scale / 2 tall.

export class Camera {
  constructor(cx = 0.5, cy = 0.5, scale = 400) { Object.assign(this, { cx, cy, scale, vw: 0, vh: 0 }); }

  setViewport(vw, vh) { this.vw = vw; this.vh = vh; }

  toScreen(tx, ty) { return [(tx - this.cx) * this.scale + this.vw / 2, (ty - this.cy) * this.scale / 2 + this.vh / 2]; }
  toSheet(sx, sy) { return [(sx - this.vw / 2) / this.scale + this.cx, ((sy - this.vh / 2) * 2) / this.scale + this.cy]; }

  // Zoom by factor f keeping screen point (sx, sy) fixed.
  zoomAt(sx, sy, f) {
    const [tx, ty] = this.toSheet(sx, sy);
    this.scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, this.scale * f));
    const [nx, ny] = this.toSheet(sx, sy);
    this.cx += tx - nx; this.cy += ty - ny;
  }

  panBy(cx0, cy0, dx, dy) {
    this.cx = cx0 - dx / this.scale;
    this.cy = cy0 - (2 * dy) / this.scale;
  }

  defaultScale() { return Math.max(160, Math.min(this.vw / 2.4, this.vh * 2 / 2.4)); }

  centreOn(cx, cy, scale = this.defaultScale()) { Object.assign(this, { cx, cy, scale }); }

  // Fit a box of sheets [x0, x1] x [y0, y1] plus a margin of `pad` sheets.
  fit({ x0, x1, y0, y1 }, pad = 3) {
    const w = x1 - x0 + pad, hgt = y1 - y0 + pad;
    this.centreOn((x0 + x1 + 1) / 2, (y0 + y1 + 1) / 2, Math.max(MIN_SCALE, Math.min(this.vw / w, (2 * this.vh) / hgt)));
  }
}

// Draws the survey of unrevealed Big Earth, revealed sheets over it, sheet
// frames, "+" markers and state labels onto the map canvas.


export function createMapView(app, canvas) {
  const ctx = canvas.getContext('2d');
  const { state, engine } = app;
  const cam = state.cam;
  const survey = createSurveyLayer(engine);
  // Rendered sheets, least recently used first. Zoomed out, sheets are kept as
  // small thumbnails (60 x 30), so thousands fit; full size only when close up.
  const imgCache = new Map();
  const IMG_KEEP = 400, THUMB_KEEP = 6000;
  let fullCount = 0;
  let dpr = 1;
  let drawPending = 0;

  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    cam.setViewport(r.width, r.height);
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    canvas.style.width = `${r.width}px`; canvas.style.height = `${r.height}px`;
    draw();
  }

  function tileImage(x, y, st, small, budget, focus) {
    const base = `${tileKey(x, y, st.hist.t)}|${app.Y}|${state.mode}|${focus}`;
    const key = small ? `${base}|s` : base;
    let c = imgCache.get(key);
    if (c) { imgCache.delete(key); imgCache.set(key, c); return c; }
    // a thumbnail can come from the full image if we still have it
    const full = small ? imgCache.get(base) : null;
    if (!full && budget.left() <= 0) return null;   // out of time this frame
    let src = full;
    if (!src) {
      src = document.createElement('canvas');
      src.width = W; src.height = H;
      const px = engine.raster(x, y, state.mode, { Y: app.Y, focus });
      src.getContext('2d').putImageData(new ImageData(px, W, H), 0, 0);
    }
    if (small) {
      c = document.createElement('canvas');
      c.width = W / 4; c.height = H / 4;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = true;
      g.drawImage(src, 0, 0, c.width, c.height);
    } else {
      c = src;
      fullCount++;
    }
    imgCache.set(key, c);
    trimImages();
    return c;
  }

  function trimImages() {
    if (imgCache.size <= IMG_KEEP && fullCount <= IMG_KEEP) return;
    for (const k of imgCache.keys()) {
      const isFull = !k.endsWith('|s');
      if (isFull && fullCount > IMG_KEEP) { imgCache.delete(k); fullCount--; }
      else if (!isFull && imgCache.size - fullCount > THUMB_KEEP) imgCache.delete(k);
      if (fullCount <= IMG_KEEP && imgCache.size - fullCount <= THUMB_KEEP) break;
    }
  }

  function clearImages() { imgCache.clear(); fullCount = 0; survey.clear(); }

  function draw() {
    if (!engine.world) return;
    cssMemo = new Map();
    cancelAnimationFrame(drawPending); drawPending = 0;
    // anything not yet rendered or surveyed is drawn as it comes, about 40 ms
    // of work a frame, so a large view fills in instead of freezing the page;
    // revealed sheets go first, then the survey around them
    const t0 = performance.now();
    const budget = { left: () => 40 - (performance.now() - t0) };
    const { vw, vh } = cam;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = css('--sea-deep');
    ctx.fillRect(0, 0, vw, vh);
    const unsurveyed = drawSurvey();
    let missing = cam.scale >= NEAR ? drawNear(budget) : drawFar(budget);
    for (const c of unsurveyed) {
      if (budget.left() <= 0) break;
      survey.image(state.mode, c.L, c.cx, c.cy, budget);
    }
    if (unsurveyed.length) missing = true;
    if (missing) drawPending = requestAnimationFrame(draw);
  }

  // The survey of the plane under everything, in chunks of CH x CH samples.
  // Chunks not surveyed yet borrow a coarser survey if one is ready. Those are
  // returned to be surveyed once the sheets are drawn: first a coarse overview
  // where nothing at all is ready (one coarse chunk covers sixteen), then the
  // rest, nearest the centre first.
  function drawSurvey() {
    const s = cam.scale, L = lodFor(s), span = CH * L;
    const [l, t] = cam.toSheet(0, 0), [r, b] = cam.toSheet(cam.vw, cam.vh);
    const [mx, my] = cam.toSheet(cam.vw / 2, cam.vh / 2);
    const want = [], overview = new Map();
    // far out a sample stands for many sheets of a smooth field: blend them
    ctx.imageSmoothingEnabled = L > 1;
    for (let cy = Math.floor(t / span); cy <= Math.floor(b / span); cy++) {
      for (let cx = Math.floor(l / span); cx <= Math.floor(r / span); cx++) {
        const [ax, ay] = cam.toScreen(cx * span, cy * span), [bx, by] = cam.toScreen((cx + 1) * span, (cy + 1) * span);
        // whole pixels, so neighbouring chunks meet without hairline gaps
        const dx = Math.floor(ax), dy = Math.floor(ay), dw = Math.ceil(bx) - dx, dh = Math.ceil(by) - dy;
        const img = survey.ready(state.mode, L, cx, cy);
        if (img) { drawChunk(img, 1, 1, CH, dx, dy, dw, dh); continue; }
        const d = Math.hypot((cx + 0.5) * span - mx, (cy + 0.5) * span - my);
        want.push({ L, cx, cy, d });
        let covered = false;
        for (let up = 1; up <= 5 && L * 2 ** up <= MAX_LOD; up++) {
          const L2 = L * 2 ** up, span2 = CH * L2;
          const px = Math.floor((cx * span) / span2), py = Math.floor((cy * span) / span2);
          const coarse = survey.ready(state.mode, L2, px, py);
          if (!coarse) continue;
          const n = span / L2;
          drawChunk(coarse, 1 + (cx * span - px * span2) / L2, 1 + (cy * span - py * span2) / L2, n, dx, dy, dw, dh);
          covered = true;
          break;
        }
        if (!covered && L * 4 <= MAX_LOD) {
          const span4 = CH * L * 4, px = Math.floor((cx * span) / span4), py = Math.floor((cy * span) / span4);
          overview.set(`${px},${py}`, { L: L * 4, cx: px, cy: py, d });
        }
      }
    }
    ctx.imageSmoothingEnabled = false;
    want.sort((p, q) => p.d - q.d);
    return [...[...overview.values()].sort((p, q) => p.d - q.d), ...want];
  }

  // Draw n x n samples of a chunk image, from sample (sx, sy), into the screen
  // box (dx, dy, dw, dh). The samples around them are drawn too and clipped
  // away, so smoothing blends into the neighbouring chunks instead of stopping
  // at the edge.
  function drawChunk(img, sx, sy, n, dx, dy, dw, dh) {
    const pw = dw / n, ph = dh / n;
    const x0 = Math.max(0, sx - 1), y0 = Math.max(0, sy - 1);
    const x1 = Math.min(SIDE, sx + n + 1), y1 = Math.min(SIDE, sy + n + 1);
    ctx.save();
    ctx.beginPath(); ctx.rect(dx, dy, dw, dh); ctx.clip();
    ctx.drawImage(img, x0, y0, x1 - x0, y1 - y0, dx - (sx - x0) * pw, dy - (sy - y0) * ph, (x1 - x0) * pw, (y1 - y0) * ph);
    ctx.restore();
  }

  // Close up: every sheet in view, with its frame and name; unrevealed ones
  // are veiled, and those next to the survey get a "+" to reveal them.
  function drawNear(budget) {
    let missing = false;
    const { vw, vh } = cam;
    const s = cam.scale, th = s / 2;
    ctx.fillStyle = fogPattern();
    ctx.fillRect(0, 0, vw, vh);
    const [l, t] = cam.toSheet(0, 0), [r, b] = cam.toSheet(vw, vh);
    const x0 = Math.floor(l), x1 = Math.ceil(r);
    const y0 = Math.floor(t), y1 = Math.ceil(b);
    const labels = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const [sx, sy] = cam.toScreen(x, y);
        const st = engine.stateAt(x, y, app.Y);
        if (st) {
          const img = sheetImage(x, y, st, s * dpr < 90, budget, sx, sy, s, th);
          if (img) {
            if (state.mode === 'political' && s > 260) labels.push(...polityLabels(x, y, st, sx, sy, s));
          } else {
            missing = true;
            ctx.fillStyle = css('--fog'); ctx.fillRect(sx, sy, s, th);
          }
        } else if (s > REVEAL_CLICK && engine.canReveal(x, y)) {
          drawPlus(sx, sy, s, th);
        }
        drawFrame(x, y, sx, sy, s, th);
      }
    }
    // labels on top
    for (const lb of labels) {
      ctx.font = `600 ${lb.size}px ${css('--font-ui')}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(12,16,22,0.75)';
      ctx.strokeText(lb.text, lb.x, lb.y);
      ctx.fillStyle = '#f4f2ec';
      ctx.fillText(lb.text, lb.x, lb.y);
      ctx.textAlign = 'left';
    }
    return missing;
  }

  // Far out: the survey fills the screen and revealed sheets are drawn from
  // the list of them (never by visiting every sheet in view, which can be
  // hundreds of millions), outlined so even a speck can be found.
  function drawFar(budget) {
    let missing = false;
    const { vw, vh } = cam;
    const s = cam.scale, th = s / 2;
    const marker = css('--marker');
    for (const key of engine.positions()) {
      const [x, y] = key.split(',').map(Number);
      const [sx, sy] = cam.toScreen(x, y);
      if (sx > vw || sy > vh || sx + s < 0 || sy + th < 0) continue;
      const st = engine.stateAt(x, y, app.Y);
      if (!st) continue;
      if (s * dpr >= 4) {
        if (!sheetImage(x, y, st, true, budget, sx, sy, s, th)) missing = true;
      }
      ctx.strokeStyle = marker; ctx.lineWidth = 1;
      const w = Math.max(3, s), h = Math.max(3, th);
      ctx.strokeRect(sx + s / 2 - w / 2, sy + th / 2 - h / 2, w, h);
    }
    // where you are: Terra, and the selected sheet
    farMark(0, 0, 'Terra', false);
    const { x, y } = state.sel;
    if (x !== 0 || y !== 0) farMark(x, y, engine.sheetName(x, y), true);
    return missing;
  }

  function farMark(x, y, text, ring) {
    const s = cam.scale;
    const [sx, sy] = cam.toScreen(x + 0.5, y + 0.5);
    if (sx < -200 || sy < -50 || sx > cam.vw + 200 || sy > cam.vh + 50) return;
    const r = Math.max(7, s * 0.6);
    if (ring) {
      ctx.strokeStyle = css('--marker'); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.font = `600 12px ${css('--font-ui')}`;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(12,16,22,0.8)';
    ctx.strokeText(text, sx + r + 4, sy);
    ctx.fillStyle = ring ? css('--marker') : '#f4f2ec';
    ctx.fillText(text, sx + r + 4, sy);
  }

  // Draw a revealed sheet's image (and the fade over it while a state elsewhere
  // is selected); false if it is not rendered yet.
  function sheetImage(x, y, st, small, budget, sx, sy, s, th) {
    // only sheets the selected nation holds need a render of their own;
    // the rest reuse their usual image under a uniform fade
    const focus = state.mode === 'political' ? state.nation : 0;
    const here = focus && st.snap.owner.includes(focus);
    const img = tileImage(x, y, st, small, budget, here ? focus : 0);
    if (!img) return false;
    ctx.imageSmoothingEnabled = img.width < W;
    ctx.drawImage(img, sx, sy, s, th);
    ctx.imageSmoothingEnabled = false;
    if (focus && !here) {
      ctx.fillStyle = `rgba(${FOCUS_FADE.join(',')},${FOCUS_ALPHA})`;
      ctx.fillRect(sx, sy, s, th);
    }
    return true;
  }

  // sheet frame & label
  function drawFrame(x, y, sx, sy, s, th) {
    const sel = state.sel.x === x && state.sel.y === y;
    ctx.strokeStyle = sel ? css('--marker') : css('--grid');
    ctx.lineWidth = sel ? 2.5 : 1;
    ctx.strokeRect(sx + 0.5, sy + 0.5, s - 1, th - 1);
    if (s > 120) {
      ctx.font = `600 ${Math.min(13, s / 22)}px ${css('--font-ui')}`;
      ctx.textBaseline = 'top';
      const label = `${engine.sheetName(x, y)}  ${signed(x)}/${signed(y)}`;
      ctx.fillStyle = 'rgba(10,14,20,0.55)';
      const w = ctx.measureText(label).width;
      ctx.fillRect(sx + 4, sy + 4, w + 10, Math.min(13, s / 22) + 8);
      ctx.fillStyle = sel ? css('--marker') : '#e9edf0';
      ctx.fillText(label, sx + 9, sy + 8);
    }
  }

  function polityLabels(x, y, st, sx, sy, s) {
    const geo = engine.sheet(x, y);
    const acc = new Map();
    for (const r of geo.regions) {
      const o = st.snap.owner[r.id];
      if (!o) continue;
      const a = acc.get(o) || { n: 0, cx: 0, cy: 0, w: 0 };
      a.n++; a.cx += r.cx * r.cells; a.cy += r.cy * r.cells; a.w += r.cells;
      acc.set(o, a);
    }
    const out = [];
    const minN = s > 900 ? 2 : s > 500 ? 4 : 7;
    for (const [o, a] of acc) {
      if (a.n < minN) continue;
      const size = Math.max(9, Math.min(15, (s / 120) * Math.sqrt(a.n) * 0.9));
      out.push({ text: engine.world.polityName(o, app.Y), x: sx + (a.cx / a.w / W) * s, y: sy + (a.cy / a.w / H) * (s / 2), size });
    }
    return out;
  }

  // The veil over unrevealed sheets close up: the survey shows through a
  // translucent wash and hatch. Rebuilt when the colour scheme changes.
  const hatch = document.createElement('canvas');
  hatch.width = hatch.height = 8;
  let fogFill = null, fogKey = '';
  function fogPattern() {
    const key = css('--fog') + css('--fog-line');
    if (fogFill && fogKey === key) return fogFill;
    const g = hatch.getContext('2d');
    g.clearRect(0, 0, 8, 8);
    g.globalAlpha = 0.5;
    g.fillStyle = css('--fog'); g.fillRect(0, 0, 8, 8);
    g.globalAlpha = 0.6;
    g.strokeStyle = css('--fog'); g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, 8); g.lineTo(8, 0); g.stroke();
    g.globalAlpha = 1;
    fogFill = ctx.createPattern(hatch, 'repeat'); fogKey = key;
    return fogFill;
  }

  function drawPlus(sx, sy, s, th) {
    const cx = sx + s / 2, cy = sy + th / 2, r = Math.min(26, s / 10);
    ctx.fillStyle = css('--marker');
    ctx.globalAlpha = 0.92;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = css('--marker-ink'); ctx.lineWidth = Math.max(2, r / 6);
    ctx.beginPath(); ctx.moveTo(cx - r / 2, cy); ctx.lineTo(cx + r / 2, cy); ctx.moveTo(cx, cy - r / 2); ctx.lineTo(cx, cy + r / 2); ctx.stroke();
    if (s > 200) {
      ctx.fillStyle = '#e9edf0';
      ctx.font = `500 12px ${css('--font-ui')}`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(12,16,22,0.6)';
      ctx.strokeText('Reveal this world', cx, cy + r + 16);
      ctx.fillText('Reveal this world', cx, cy + r + 16);
      ctx.textAlign = 'left';
    }
  }

  // Which sheet and cell is under screen point (sx, sy).
  function cellAt(sx, sy) {
    const [tx, ty] = cam.toSheet(sx, sy);
    const x = Math.floor(tx), y = Math.floor(ty);
    const i = Math.floor((tx - Math.floor(tx)) * W), j = Math.floor((ty - y) * H);
    return { x, y, i, j, k: j * W + i };
  }

  app.bus.on('draw', draw);
  app.bus.on('invalidate', clearImages);
  window.addEventListener('resize', resize);
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', draw);

  return { canvas, draw, resize, cellAt };
}

// Pointer, wheel and button input on the map: pan, zoom, hover and click.


export function attachMapInput(app, view) {
  const { canvas } = view;
  const { state, engine } = app;
  const cam = state.cam;
  const tip = $('tip');
  let drag = null;

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, cx: cam.cx, cy: cam.cy, moved: false };
  });
  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      if (drag.moved) {
        cam.panBy(drag.cx, drag.cy, dx, dy);
        tip.hidden = true;
        view.draw();
        return;
      }
    }
    hover(e.clientX - rect.left, e.clientY - rect.top);
  });
  canvas.addEventListener('pointerup', (e) => {
    const rect = canvas.getBoundingClientRect();
    if (drag && !drag.moved) click(e.clientX - rect.left, e.clientY - rect.top);
    drag = null;
  });
  canvas.addEventListener('pointerleave', () => { tip.hidden = true; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  function zoomAt(sx, sy, f) { cam.zoomAt(sx, sy, f); view.draw(); }

  function hover(sx, sy) {
    const c = view.cellAt(sx, sy);
    tip.innerHTML = tooltipHtml(app, c, cam.scale > REVEAL_CLICK);
    tip.hidden = false;
    const wrap = canvas.parentElement.getBoundingClientRect();
    const tw = tip.offsetWidth, tH = tip.offsetHeight;
    tip.style.left = `${Math.min(wrap.width - tw - 8, sx + 14)}px`;
    tip.style.top = `${Math.min(wrap.height - tH - 8, sy + 14)}px`;
  }

  // Close up, clicking a "+" sheet reveals it; clicking a state opens its
  // profile, and clicking sea or stateless land closes it. Further out, a
  // click picks a sheet, and the panel says what is there and how to get there.
  function click(sx, sy) {
    const c = view.cellAt(sx, sy);
    app.select(c.x, c.y);
    const st = engine.stateAt(c.x, c.y, app.Y);
    if (cam.scale < NEAR) {
      state.nation = 0;
    } else if (!st) {
      state.nation = 0;
      if (cam.scale > REVEAL_CLICK && app.reveal(c.x, c.y)) return;
    } else {
      const info = engine.cell(c.x, c.y, c.k, undefined, app.Y);
      state.nation = info.region >= 0 && !info.ocean ? info.owner || 0 : 0;
    }
    app.refresh();
    if (state.nation) app.bus.emit('panelTop');
  }

  $('zoomIn').addEventListener('click', () => zoomAt(cam.vw / 2, cam.vh / 2, 1.4));
  $('zoomOut').addEventListener('click', () => zoomAt(cam.vw / 2, cam.vh / 2, 1 / 1.4));
  $('home').addEventListener('click', () => { cam.centreOn(0.5, 0.5); app.select(0, 0); app.refresh(); });
  // fit every revealed sheet, plus a ring of unrevealed ones to reveal next
  $('whole').addEventListener('click', () => { cam.fit(engine.bounds()); view.draw(); });
  // a few thousand sheets across: far enough to see other climates, other
  // species and other eras around wherever you are
  $('far').addEventListener('click', () => { cam.centreOn(cam.cx, cam.cy, Math.max(MIN_SCALE, cam.vw / 2500)); view.draw(); });
}

// The map tooltip: what is under the pointer. Unrevealed sheets are described
// from the survey, which generates nothing; `near`: close enough that a click
// on a "+" sheet reveals it.


export function tooltipHtml(app, c, near = true) {
  const { engine } = app;
  const world = engine.world;
  const name = esc(engine.sheetName(c.x, c.y));
  if (!engine.isRevealed(c.x, c.y)) {
    const how = near && engine.canReveal(c.x, c.y) ? 'Click to reveal it.' : 'Click to see what is there, and send an expedition.';
    return `<b>${name}</b><span>Unrevealed: ${surveyFacts(engine.survey(c.x, c.y)).join(', ')}.</span><span>${how}</span>`;
  }
  const info = engine.cell(c.x, c.y, c.k, undefined, app.Y);
  const deg = `${info.temp >= 1e6 ? spanYears(info.temp) : Math.round(info.temp)} °C`;
  if (info.region < 0 || info.ocean) {
    return `<b>${info.seaName}</b><span>${name} · ${deg}</span>`;
  }
  const { owner: o, culture: cu } = info;
  return `<b>${esc(info.regionName)}</b>
        <span>${o ? `<i class="sw" style="background:${polityCss(world, o)}"></i>${esc(world.polityName(o, app.Y))}` : 'No state'}</span>
        <span>${cu ? `<i class="sw" style="background:${cultureCss(world, cu)}"></i>${esc(world.cultureName(cu))}${speciesTag(app, cu)}` : 'Uninhabited'}</span>
        <span>${esc(info.biomeName)} · ${deg} · ${cu ? esc(info.era) : '—'}${cu ? ` · ${fmtPop(info.pop)} people` : ''}</span>`;
}
