// Map rendering, headless: colours, the map-mode registry, and the rasteriser
// that turns a sheet's state into W x H RGBA pixels (runs in a worker or Node).
//
// Map modes say how a province's state is drawn over the terrain. Register new
// ones with registerMapMode(); a game can add its own (territory, supply, fog of
// war...) without touching the rasteriser. A mode is
// { id, label, legend, paint?, border? }:
//   paint(rgb, cell) -> rgb   tint a land cell that belongs to a province
//   border(snap, r) -> value  cells whose value differs from their right or
//                             lower neighbour's (and is non-zero) get a dark edge
//   legend                    { kind: 'text', text } or { kind: 'ramp', title, from, to }
// `cell` is { world, snap, r (province id), biome, Y, focus }.
//
// A mode can also say how unrevealed worlds look, from the engine's survey of
// the macro layer (BigEarth#survey): survey(info) -> rgb, with legend.survey
// saying what the colour means. Modes without one show the climate.

import { H, W } from './core/frame.js';
import { hashN } from './core/random.js';
import { BIOME, HAB, SURFACE, cellBiome, cellTemp, seaState } from './geo/index.js';
import { density } from './world/stats.js';
import { cultureSpecies } from './species.js';

// Colours: biomes, the technology/density ramp, and per-world colours for
// states and peoples.

export const BIOME_RGB = [
  [27, 52, 78], [232, 238, 240], [160, 163, 140], [78, 105, 78], [136, 125, 112], [214, 192, 140],
  [184, 180, 112], [108, 150, 84], [181, 164, 82], [62, 122, 62], [128, 174, 92], [92, 112, 70],
  [150, 98, 66], [168, 104, 72], [100, 98, 96],
];
// barren land and basins where there is air but never was water: ochre, against
// an airless world's rust
const DRY_RGB = [188, 158, 108];
const dry = (geo, k) => geo.surface && geo.surface[k] === SURFACE.DRY;

export const GREY = [150, 150, 145];
export const UNKNOWN = [128, 128, 128];

export function hsl(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [Math.round(255 * f(0)), Math.round(255 * f(8)), Math.round(255 * f(4))];
}

export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const rgbCss = ([r, g, b]) => `rgb(${r},${g},${b})`;

// perceptually ordered ramp for technology (0..11) and density
const RAMP = [[38, 24, 64], [60, 64, 130], [36, 120, 150], [40, 160, 120], [150, 196, 70], [240, 214, 70], [250, 240, 200]];
export function ramp(f) {
  f = Math.max(0, Math.min(0.9999, f)) * (RAMP.length - 1);
  const i = Math.floor(f), t = f - i;
  return RAMP[i].map((v, k) => Math.round(v + (RAMP[i + 1][k] - v) * t));
}
export function rampCss(f) { return rgbCss(ramp(f)); }

// Per-world caches of polity and culture colours.
const caches = new WeakMap();
function cacheOf(world) {
  let c = caches.get(world);
  if (!c) { c = new Map(); caches.set(world, c); }
  return c;
}

export function polityRgb(world, id) {
  const cache = cacheOf(world);
  let c = cache.get(id);
  if (!c) {
    const p = world.polities.get(id);
    c = p ? hsl(...p.color) : UNKNOWN;
    cache.set(id, c);
  }
  return c;
}
export function cultureRgb(world, id) {
  const cache = cacheOf(world), k = -id;
  let c = cache.get(k);
  if (!c) {
    const cu = world.cultures.get(id);
    c = cu ? hsl(cu.hue, 55, 52) : UNKNOWN;
    cache.set(k, c);
  }
  return c;
}
// Species colours: humans a muted slate so every other lineage stands out.
export function speciesRgb(world, cid) {
  const cache = cacheOf(world), k = `s${cid}`;
  let c = cache.get(k);
  if (!c) {
    const sp = cultureSpecies(world.cultures.get(cid));
    c = sp.id === 'human' ? [120, 130, 150] : hsl(sp.hue, 70, 52);
    cache.set(k, c);
  }
  return c;
}
export function speciesCss(world, cid) { return rgbCss(speciesRgb(world, cid)); }
export function polityCss(world, id) { return rgbCss(polityRgb(world, id)); }
export function cultureCss(world, id) { return rgbCss(cultureRgb(world, id)); }
export function clearColorCache(world) { if (world) caches.delete(world); }

// Map modes: how a province's state is drawn over the terrain. Register new
// ones with registerMapMode(); a game can add its own (territory, supply,
// fog of war...) without touching the rasteriser.
//
// A mode is { id, label, legend, paint?, border?, survey? }:
//   paint(rgb, cell) -> rgb   tint a land cell that belongs to a province
//   border(cell) -> value     cells whose value differs from their right or
//                             lower neighbour's (and is non-zero) get a dark edge
//   survey(info) -> rgb       colour an unrevealed world from BigEarth#survey
//                             (not called for the Gap, empty space or a small
//                             world, which look the same in every mode)
//   legend                    { kind: 'text', text } or { kind: 'ramp', title, from, to },
//                             plus survey: what the survey colours mean
// `cell` is { world, snap, r (province id), biome, Y, focus }.


const modes = new Map();

export function registerMapMode(mode) {
  if (!mode.id) throw new Error('map mode needs an id');
  modes.set(mode.id, mode);
  return mode;
}
export function getMapMode(id) { return modes.get(id); }
export function mapModes() { return [...modes.values()]; }

// Unrevealed worlds, from the engine's survey of the macro layer.

// A world seen from afar, by its mean warming against Terra: snowball white,
// glacial blues, Earthlike sea and land, hothouse olive, steaming greenhouse
// greys, then Venusian rust darkening with the heat.
const CLIMATE_RGB = [
  [-60, [240, 244, 248]], [-35, [214, 226, 236]], [-18, [168, 190, 208]], [-7, [104, 140, 158]],
  [0, [58, 104, 118]], [6, [66, 116, 98]], [16, [100, 132, 80]], [30, [146, 138, 84]],
  [60, [160, 150, 124]], [119.9, [148, 140, 128]], [120, [168, 100, 62]], [300, [134, 62, 40]],
  [500, [98, 40, 32]],
];
export function climateRgb(dT) {
  const pts = CLIMATE_RGB;
  if (dT <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (dT < pts[i][0]) return mix(pts[i - 1][1], pts[i][1], (dT - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]));
  }
  return pts[pts.length - 1][1];
}

// A lineage's colour, as in the Species mode; darker while not yet sapient.
function lineageRgb(info) {
  const l = info.lineage;
  if (!l) return mix(climateRgb(info.dT), [40, 40, 44], 0.55);
  if (!info.sapient) return hsl(l.hue, 28, 30);
  return l.id === 'human' ? [120, 130, 150] : hsl(l.hue, 70, 52);
}
const quiet = (info) => mix(climateRgb(info.dT), [70, 74, 80], info.sapient ? 0.45 : 0.7);
const fedRgb = (id) => hsl(hashN(id) % 360, 62, 56);
// A world's climate from afar. An ocean world is deeper blue, unless its sea is
// frozen or boiling; one with no water is ochre rock; one where nothing lives
// is greyed, its rock bare.
function climateOrSea(info) {
  if (info.water === false) return [200, 168, 108];
  const rgb = info.planet === 'ocean' && info.dT > -18 && info.dT < 60
    ? mix(climateRgb(info.dT), [30, 62, 96], 0.55) : climateRgb(info.dT);
  return info.life === false ? mix(rgb, [116, 118, 122], 0.55) : rgb;
}

// Worlds with nothing on them to map, the same in every mode: the Gap's open
// space, empty space where no planets form, and a small world's dusty rock
// (pinker than a Venusian world's).
const LIFELESS_RGB = { gap: [14, 16, 26], void: [3, 3, 6], small: [196, 126, 98] };

/** The colour of an unrevealed world in a map mode, from BigEarth#survey(x, y). */
export function surveyRgb(modeId, info) {
  const lifeless = LIFELESS_RGB[info.planet];
  if (lifeless) return lifeless;
  const mode = getMapMode(modeId);
  return mode && mode.survey ? mode.survey(info) : climateOrSea(info);
}

registerMapMode({
  id: 'political', label: 'States',
  legend: { kind: 'text', text: 'States; grey land is stateless', survey: 'Unrevealed worlds: interworld federations in colour' },
  paint(rgb, { world, snap, r }) {
    const o = snap.owner[r];
    if (o) rgb = mix(rgb, polityRgb(world, o), 0.78);
    else rgb = mix(rgb, GREY, snap.culture[r] ? 0.55 : 0.2);
    return rgb;
  },
  border: (snap, r) => snap.owner[r],
  survey: (info) => (info.federation ? fedRgb(info.federation) : quiet(info)),
});

registerMapMode({
  id: 'culture', label: 'Peoples',
  legend: { kind: 'text', text: 'Language families; related peoples share hues', survey: 'Unrevealed worlds: who their peoples are' },
  paint(rgb, { world, snap, r }) {
    const c = snap.culture[r];
    return c ? mix(rgb, cultureRgb(world, c), 0.8) : mix(rgb, GREY, 0.3);
  },
  border: (snap, r) => snap.culture[r],
  survey: lineageRgb,
});

registerMapMode({
  id: 'species', label: 'Species',
  legend: { kind: 'text', text: 'Sapient species; humans in slate', survey: 'Unrevealed worlds: dark where none is sapient yet' },
  paint(rgb, { world, snap, r }) {
    const c = snap.culture[r];
    return c ? mix(rgb, speciesRgb(world, c), 0.85) : mix(rgb, GREY, 0.3);
  },
  survey: lineageRgb,
});

registerMapMode({
  id: 'tech', label: 'Technology',
  legend: { kind: 'ramp', title: 'Technology', from: 'Foragers', to: 'Information age', survey: 'Unrevealed worlds: what their era allows' },
  paint(rgb, { snap, r }) {
    return snap.culture[r] ? mix(rgb, ramp(snap.tech[r] / 11), 0.85) : mix(rgb, GREY, 0.3);
  },
  survey: (info) => (info.sapient ? ramp(info.tech / 11) : quiet(info)),
});

registerMapMode({
  id: 'density', label: 'Density',
  legend: { kind: 'ramp', title: 'People per cell', from: 'Sparse', to: 'Dense', survey: 'Unrevealed worlds: what their era can feed' },
  paint(rgb, { snap, r, biome }) {
    const dd = snap.culture[r] ? Math.log10(1 + 1000 * density(snap.tech[r]) * HAB[biome]) / 3 : 0;
    return mix(rgb, ramp(dd), 0.85);
  },
  survey: (info) => (info.sapient ? ramp(Math.log10(1 + 500 * density(info.tech)) / 3) : quiet(info)),
});

registerMapMode({
  id: 'terrain', label: 'Terrain',
  legend: { kind: 'text', text: 'Climate and terrain at this date', survey: 'Unrevealed worlds: their climate; ocean worlds deeper blue, worlds with no water ochre, lifeless ones grey, small airless worlds pink, the Gap and empty space black' },
  survey: climateOrSea,
});

// A selected nation stands out; everything else, sea included, fades towards
// this colour by this much. A sheet the nation does not touch fades uniformly,
// so a viewer can draw its usual image under a translucent overlay instead.
export const FOCUS_FADE = [110, 112, 116], FOCUS_ALPHA = 0.6;

// Turns a sheet's state at one snapshot into a W x H RGBA image for one map
// mode. Headless: returns pixels, so it runs in a worker or in Node too.


// The bare terrain colour of cell k at year Y.
export function terrainRgb(geo, k, Y, b = cellBiome(geo, k, Y)) {
  let rgb = BIOME_RGB[b];
  if (b === BIOME.OCEAN) {
    const depth = Math.min(1, -geo.elev[k] / 0.4);
    const sea = seaState(geo, k, Y);
    if (sea === 'void') return spaceRgb(geo, k);
    if (sea === 'empty') return emptyRgb(geo, k);
    // a small world's lowlands: dust-filled basins that never held seas long;
    // where there never was water, dry ochre ones
    if (sea === 'basin') {
      const d = Math.min(1, -geo.elev[k] / 0.3);
      return dry(geo, k) ? mix([162, 132, 90], [118, 92, 62], d) : mix([150, 92, 64], [110, 64, 48], d);
    }
    const T = cellTemp(geo, k, Y);
    if (sea === 'dry') return mix([128, 84, 62], [84, 50, 40], depth);
    rgb = mix([52, 92, 120], [20, 38, 60], depth);
    // pack ice thickens poleward of the freezing line; steam rises off hot seas
    if (T < -6) rgb = mix(rgb, mix([214, 226, 234], [176, 196, 212], depth), Math.min(1, (-6 - T) / 8));
    if (sea === 'steam') rgb = mix(rgb, [150, 146, 130], Math.min(1, (T - 60) / 50));
    return rgb;
  }
  if (b === BIOME.BARREN && dry(geo, k)) rgb = DRY_RGB;
  const shade = 1 + Math.min(0.25, geo.elev[k] * 0.3);
  rgb = rgb.map((v) => v * shade);
  // scorched rock darkens and reddens as it heats towards Venus
  if (b === BIOME.SCORCHED) rgb = mix(rgb, [96, 40, 30], Math.min(1, (cellTemp(geo, k, Y) - 48) / 350));
  return rgb;
}

// Empty space, in a universe with no stars or planets: near-black, with a faint
// haze of gas that runs on across sheet edges.
function emptyRgb(geo, k) {
  const X = geo.x * W + (k % W), Y = geo.y * H + ((k / W) | 0);
  const g = 2 + 3 * Math.sin(X / 41 + 2 * Math.sin(Y / 57)) ** 2 * Math.sin(Y / 37 + Math.sin(X / 29)) ** 2;
  return [3 + g, 3 + g, 6 + 1.5 * g];
}

// The Gap: dark space with a scatter of asteroids, thicker along the belt.
function spaceRgb(geo, k) {
  const i = k % W, j = (k / W) | 0;
  const belt = Math.exp(-(((j - H / 2) / (H / 5)) ** 2));
  const h = hashN(geo.x, geo.y, k, 'rock') / 4294967296;
  if (h < 0.015 + 0.06 * belt) return mix([92, 86, 78], [150, 140, 124], h * 20 % 1);
  const glow = 6 * belt + 4 * Math.sin(i / 17 + j / 9) ** 2;
  return [10 + glow, 12 + glow, 20 + glow];
}

/**
 * @param {import('../world/world.js').World} world
 * @param {number} x
 * @param {number} y
 * @param {import('../world/snapshot.js').Snapshot|null} snap
 * @param {number} Y        year (sets sea level, ice and biomes)
 * @param {string} modeId   a registered map mode
 * @param {{focus?: number, out?: Uint8ClampedArray}} [opts]  focus: a polity to highlight
 * @returns {Uint8ClampedArray} W * H * 4 RGBA bytes
 */
export function rasterTile(world, x, y, snap, Y, modeId, { focus = 0, out } = {}) {
  const geo = world.geo(x, y);
  const d = out || new Uint8ClampedArray(W * H * 4);
  const mode = getMapMode(modeId);
  if (!mode) throw new Error(`unknown map mode ${modeId}`);
  const { region } = geo;
  const border = snap && mode.border;
  const val = (k) => (region[k] < 0 ? 0 : border(snap, region[k]));
  const cell = { world, snap, r: -1, biome: 0, Y, focus };
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      const b = cellBiome(geo, k, Y);
      let rgb = terrainRgb(geo, k, Y, b);
      if (b !== BIOME.OCEAN) {
        const r = region[k];
        if (r >= 0 && snap && mode.paint) {
          cell.r = r; cell.biome = b;
          rgb = mode.paint(rgb, cell);
        }
        if (border) {
          const v = val(k);
          const right = i < W - 1 ? val(k + 1) : v, down = j < H - 1 ? val(k + W) : v;
          if (v && (right !== v || down !== v)) rgb = rgb.map((c) => c * 0.45);
        }
      }
      if (focus && !(b !== BIOME.OCEAN && region[k] >= 0 && snap && snap.owner[region[k]] === focus)) rgb = mix(rgb, FOCUS_FADE, FOCUS_ALPHA);
      d[k * 4] = rgb[0]; d[k * 4 + 1] = rgb[1]; d[k * 4 + 2] = rgb[2]; d[k * 4 + 3] = 255;
    }
  }
  return d;
}
