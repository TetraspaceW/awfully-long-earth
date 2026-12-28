// The survey layer: unrevealed Big Earth coloured from the engine's survey of
// the macro layer (BigEarth#survey), so the map can show the endless plane at
// any zoom without generating anything.
//
// The plane is sampled in chunks of CH x CH samples at a level of detail L: one
// sample (the sheet nearest the middle) for every L x L sheets, L a power of
// two. Each chunk also keeps a border one sample wide from its neighbours, so a
// viewer smoothing samples into a picture can blend across chunk edges. Samples
// are packed into typed arrays and kept apart from their colours, so switching
// map mode only recolours them. Both are least-recently-used caches.

import { surveyRgb } from '../render.js';

export const CH = 32;
export const SIDE = CH + 2;   // samples along a chunk's image, border included
const INFO_KEEP = 600, IMG_KEEP = 900;
const SAMPLE_PX = 5;   // a sample is drawn at least this many pixels wide
export const MAX_LOD = 2 ** 24;

// The level of detail for a map scale (pixels per sheet width).
export function lodFor(scale) {
  let L = 1;
  while (scale * L < SAMPLE_PX && L < MAX_LOD) L *= 2;
  return L;
}

const touch = (cache, key) => {
  const v = cache.get(key);
  if (v !== undefined) { cache.delete(key); cache.set(key, v); }
  return v;
};
const trim = (cache, keep) => {
  for (const k of cache.keys()) { if (cache.size <= keep) break; cache.delete(k); }
};

export function createSurveyLayer(engine) {
  const infos = new Map();   // `${L}|${cx}|${cy}` -> packed samples
  const imgs = new Map();    // `${mode}|${L}|${cx}|${cy}` -> canvas
  // planet kinds, laws, lineages and federations are few: stored once, referenced by index
  let lineages = [], lineageIx = new Map(), feds = [], fedIx = new Map(), planets = [], planetIx = new Map();
  let laws = [], lawIx = new Map(), looks = [], lookIx = new Map();
  const intern = (list, index, key, value) => {
    let i = index.get(key);
    if (i === undefined) { i = list.length; list.push(value); index.set(key, i); }
    return i;
  };

  function computeInfo(L, cx, cy) {
    const n = SIDE * SIDE, half = L >> 1;
    const c = {
      L, cx, cy,
      dT: new Float32Array(n), tech: new Float32Array(n), shift: new Float64Array(n), pod: new Float64Array(n),
      sapient: new Uint8Array(n), lin: new Int16Array(n), fed: new Int32Array(n), planet: new Uint8Array(n),
      law: new Int8Array(n), look: new Int8Array(n), flags: new Uint8Array(n),   // flags: 1 water, 2 life
    };
    for (let j = 0; j < SIDE; j++) {
      for (let i = 0; i < SIDE; i++) {
        const k = j * SIDE + i;
        const s = engine.survey((cx * CH + i - 1) * L + half, (cy * CH + j - 1) * L + half);
        c.dT[k] = s.dT; c.tech[k] = s.tech; c.shift[k] = s.shift; c.pod[k] = s.pod; c.sapient[k] = s.sapient ? 1 : 0;
        c.lin[k] = s.lineage ? intern(lineages, lineageIx, `${s.lineage.id}|${s.lineage.name}`, s.lineage) : -1;
        c.fed[k] = s.federation ? intern(feds, fedIx, s.federation, s.federation) : -1;
        c.planet[k] = intern(planets, planetIx, s.planet, s.planet);
        c.law[k] = s.law ? intern(laws, lawIx, s.law.id, s.law) : -1;
        c.look[k] = s.look ? intern(looks, lookIx, s.look.id, s.look) : -1;
        c.flags[k] = (s.water ? 1 : 0) | (s.life ? 2 : 0);
      }
    }
    return c;
  }

  // Sample k of a chunk as a survey record (what render.js's survey colours take).
  function unpack(c, k) {
    const half = c.L >> 1;
    return {
      x: (c.cx * CH + (k % SIDE) - 1) * c.L + half, y: (c.cy * CH + Math.floor(k / SIDE) - 1) * c.L + half,
      planet: planets[c.planet[k]], law: c.law[k] < 0 ? null : laws[c.law[k]],
      look: c.look[k] < 0 ? null : looks[c.look[k]],
      water: (c.flags[k] & 1) === 1, life: (c.flags[k] & 2) === 2, dT: c.dT[k], tech: c.tech[k], shift: c.shift[k], pod: c.pod[k], sapient: c.sapient[k] === 1,
      lineage: c.lin[k] < 0 ? null : lineages[c.lin[k]],
      federation: c.fed[k] < 0 ? null : feds[c.fed[k]],
    };
  }

  function paint(mode, c) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIDE;
    const g = canvas.getContext('2d');
    const im = g.createImageData(SIDE, SIDE);
    for (let k = 0; k < SIDE * SIDE; k++) {
      const rgb = surveyRgb(mode, unpack(c, k));
      im.data[k * 4] = rgb[0]; im.data[k * 4 + 1] = rgb[1]; im.data[k * 4 + 2] = rgb[2]; im.data[k * 4 + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    return canvas;
  }

  /**
   * The image of chunk (cx, cy) at level L in a map mode: SIDE x SIDE pixels,
   * one per sample, the chunk's own samples inside a border one sample wide. If
   * it has not been surveyed yet, it is surveyed now when the frame's budget
   * allows (a few tens of milliseconds), otherwise null.
   */
  function image(mode, L, cx, cy, budget) {
    const key = `${mode}|${L}|${cx}|${cy}`;
    let img = touch(imgs, key);
    if (img) return img;
    const ik = `${L}|${cx}|${cy}`;
    let c = touch(infos, ik);
    if (!c) {
      if (!budget || budget.left() <= 0) return null;
      c = computeInfo(L, cx, cy);
      infos.set(ik, c);
      trim(infos, INFO_KEEP);
    }
    img = paint(mode, c);
    imgs.set(key, img);
    trim(imgs, IMG_KEEP);
    return img;
  }

  // The image of a chunk only if it is ready (or its samples are), never surveying.
  const ready = (mode, L, cx, cy) => image(mode, L, cx, cy, null);

  function clear() {
    infos.clear(); imgs.clear();
    lineages = []; lineageIx = new Map(); feds = []; fedIx = new Map(); planets = []; planetIx = new Map();
    laws = []; lawIx = new Map(); looks = []; lookIx = new Map();
  }

  return { image, ready, clear };
}
