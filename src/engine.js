// BigEarth: the headless engine a game (or the explorer UI) is built on.
//
// It owns a World, reveals sheets, answers questions about the map, and emits
// events when the world changes. It touches no DOM.
//
//   const earth = BigEarth.create({ seed: 20000 });
//   earth.on('reveal', ({ x, y }) => ...);
//   if (earth.canReveal(2, 0)) earth.reveal(2, 0);
//   earth.expedition(-333, 170);        // reveal a sheet anywhere, adjacent or not
//   earth.survey(700, -300);            // what is out there, without generating it
//   earth.cell(1, 0, 120, 60);          // what is at a cell, in 2000 CE
//   earth.players(2000);                // leading powers
//   const save = earth.save();          // JSON string; BigEarth.load(save)
//
// Events: 'reveal' { x, y, tile, expedition? }, 'load' { world }, '*' (everything).

import { Emitter } from './core/util.js';
import { W, neighbourPos, posKey, PRESENT, PRESENT_LAYER, eraName, techCap } from './core/frame.js';
import { World } from './world/world.js';
import { tileStateAt, players, worldPowers, peoplesOn, regionFigures } from './world/stats.js';
import { buildTerra } from './terra.js';
import { canGenerate, generateTile, regionName, FORWARD_SYSTEMS } from './history/index.js';
import { nationProfile } from './profile.js';
import { BIOME, BIOME_NAMES, cellBiome, cellTemp, seaState, climateName, SEA_STATES } from './geo/index.js';
import { development, divergence, eraShift, federationAt, FED_ERA } from './macro.js';
import { cultureSpecies, habitatName, lineageAt, refreshSpecies, speciesInfo } from './species.js';
import { habitable, planetAt, planetName, planetNote } from './planet.js';
import { LAWS, LOOKS as LOOK_NAMES, MEDIUM_TEMP, PIGMENTS } from './physics.js';
import { rasterTile } from './render.js';

// Terra's present-day neighbours, revealed in a new world.
export const START_RING = [[1, 0], [-1, 0], [0, -1], [0, 1]];

export class BigEarth extends Emitter {
  /**
   * @param {World} world
   * @param {{systems?: readonly object[]}} [opts]
   *   systems: the history pipeline new sheets are generated with (default
   *   FORWARD_SYSTEMS; see src/history/forward.js). Not saved.
   */
  constructor(world, { systems = FORWARD_SYSTEMS } = {}) {
    super();
    this.world = world;
    this.systems = systems;
  }

  /** A new world: Terra's record plus, by default, its four neighbours. */
  static create({ seed = 20000, ring = START_RING, systems, warn } = {}) {
    const w = new World(seed);
    buildTerra(w, warn);
    const e = new BigEarth(w, { systems });
    for (const [x, y] of ring) generateTile(w, x, y, { systems: e.systems });
    return e;
  }

  static load(json, opts) {
    const world = World.deserialize(json);
    // worlds saved under earlier species rules follow the current ones
    refreshSpecies(world);
    return new BigEarth(world, opts);
  }

  save() { return this.world.serialize(); }

  // Replace the world in place (keeps listeners).
  adopt(world) {
    this.world = world;
    this.emit('load', { world });
  }

  get seed() { return this.world.seed; }

  // The moment the map shows: Big Earth exists only in its present. Queries
  // take an earlier year to read a sheet's backstory (1000-2000 CE).
  get year() { return PRESENT; }

  // ------------------------------------------------------------- revealing

  canReveal(x, y) { return canGenerate(this.world, x, y); }

  isRevealed(x, y) { return this.world.hasTile(x, y, PRESENT_LAYER); }

  reveal(x, y) {
    if (!this.canReveal(x, y)) return null;
    const tile = generateTile(this.world, x, y, { systems: this.systems });
    this.emit('reveal', { x, y, tile });
    return tile;
  }

  /**
   * Reveal sheet (x, y) wherever it is, next to revealed sheets or not. With no
   * revealed neighbours to take boundary conditions from, it is shaped by the
   * macro layer alone, which is all order independence promises anyway; its
   * own neighbours can then be revealed as usual. Null if already revealed.
   */
  expedition(x, y) {
    if (this.isRevealed(x, y)) return null;
    const tile = generateTile(this.world, x, y, { systems: this.systems });
    this.emit('reveal', { x, y, tile, expedition: true });
    return tile;
  }

  // Reveal every revealable neighbour of (x, y), in this order; returns those revealed.
  revealAround(x, y, order = ['N', 'E', 'S', 'W']) {
    const out = [];
    for (const d of order) {
      const p = neighbourPos(x, y, d);
      if (this.reveal(p.x, p.y)) out.push(p);
    }
    return out;
  }

  // Bounding box of revealed sheets.
  bounds() {
    let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
    for (const h of this.world.tiles.values()) {
      x0 = Math.min(x0, h.x); x1 = Math.max(x1, h.x); y0 = Math.min(y0, h.y); y1 = Math.max(y1, h.y);
    }
    return { x0, x1, y0, y1 };
  }

  // -------------------------------------------------------------- queries

  sheet(x, y) { return this.world.geo(x, y); }
  sheetName(x, y) { return this.world.tileName(x, y); }
  stateAt(x, y, Y = this.year) { return tileStateAt(this.world, x, y, Y); }

  /** Everything about cell (i, j) of sheet (x, y) in year Y; pass j = undefined to give a cell index k as i. */
  cell(x, y, i, j, Y = this.year) {
    const geo = this.sheet(x, y);
    const k = j === undefined ? i : j * W + i;
    const biome = cellBiome(geo, k, Y);
    const sea = seaState(geo, k, Y);
    const out = {
      // a sea of plasma, quarks or strange matter is as hot as what fills it
      x, y, k, biome, biomeName: BIOME_NAMES[biome], temp: MEDIUM_TEMP[sea] ?? cellTemp(geo, k, Y), elev: geo.elev[k],
      ocean: biome === BIOME.OCEAN, sea: biome === BIOME.OCEAN ? sea : null,
      seaName: SEA_STATES[sea],
      region: geo.region[k], revealed: false,
    };
    const st = this.stateAt(x, y, Y);
    if (!st) return out;
    out.revealed = true;
    const r = geo.region[k];
    if (r < 0) return out;
    const tech = st.snap.tech[r];
    const reg = geo.regions[r];
    Object.assign(out, {
      regionName: regionName(this.world, geo, r),
      owner: st.snap.owner[r], culture: st.snap.culture[r], tech, era: eraName(tech),
      ...regionFigures(geo, reg, tech, Y, undefined, this.world.cultures.get(st.snap.culture[r])),
    });
    return out;
  }

  /** Province r of sheet (x, y) and its state in year Y. */
  province(x, y, r, Y = this.year) {
    const geo = this.sheet(x, y);
    const reg = geo.regions[r];
    if (!reg) return null;
    const st = this.stateAt(x, y, Y);
    const base = { x, y, r, name: regionName(this.world, geo, r), region: reg };
    if (!st) return base;
    const tech = st.snap.tech[r];
    return { ...base, owner: st.snap.owner[r], culture: st.snap.culture[r], tech, ...regionFigures(geo, reg, tech, Y, undefined, this.world.cultures.get(st.snap.culture[r])) };
  }

  players(Y = this.year, only = null, n = 10) { return players(this.world, Y, only, n); }
  powers(Y = this.year, only = null) { return worldPowers(this.world, Y, only); }
  peoples(x, y, Y = this.year) {
    const st = this.stateAt(x, y, Y);
    return st ? peoplesOn(this.world, x, y, st.snap, Y) : [];
  }
  profile(pid, Y = this.year) { return nationProfile(this.world, pid, Y); }
  polity(pid) { return this.world.polities.get(pid); }
  culture(cid) { return this.world.cultures.get(cid); }

  // Mean warming against Terra and its name, for a sheet: its place in the
  // climate field plus its orbit. Null for the Gap (no planet) and a small
  // world (no air to have a climate).
  climate(x, y) {
    const p = this.planet(x, y);
    if (!habitable(p)) return null;
    const dT = this.world.atlas.climateAt(x + 0.5, y + 0.5) + p.dT;
    return { dT, name: climateName(dT) };
  }
  // Whether anything can live on this sheet: it has air, the laws of its
  // universe allow life, and its climate is neither a snowball nor Venusian.
  canLive(x, y) {
    const c = this.climate(x, y);
    return !!c && planetAt(this.seed, x, y).physics.life && c.dT > -35 && c.dT < 120;
  }
  // What kind of planet this sheet is (see planet.js), with `name` and
  // `note`, a description of how it and its sky differ from Terra's (or null).
  // Cheap: it doesn't build the sheet's geography.
  planet(x, y) {
    const p = planetAt(this.seed, x, y);
    return { ...p, name: planetName(p), note: planetNote(p) };
  }
  // Years this sheet's development runs ahead (+) or behind (-) Terra's.
  drift(x, y, Y = this.year) { return eraShift(this.seed, x + 0.5, y + 0.5, Y); }
  // How long ago this sheet's history parted from Terra's.
  divergence(x, y, Y = this.year) { return divergence(this.seed, x + 0.5, y + 0.5, Y); }

  // The species (see species.js) of a people.
  speciesOf(cid) { return cultureSpecies(this.world.cultures.get(cid)); }

  // The sheet's sapient lineage: once revealed, that of most of its peoples;
  // otherwise the one expected at its centre. `notYet` when the lineage has not
  // become sapient by this year; null on a snowball or runaway-greenhouse world,
  // a small world, the Gap or empty space, or under physics that allows no life,
  // where nothing does, and for Terra's own humans.
  lineage(x, y, Y = this.year) {
    const st = this.stateAt(x, y, Y);
    let sp = null;
    if (st) {
      const count = new Map();
      for (const c of st.snap.culture) {
        if (!c) continue;
        const s = this.speciesOf(c);
        count.set(s.name, [s, (count.get(s.name)?.[1] || 0) + 1, habitatName(this.world.cultures.get(c))]);
      }
      const top = [...count.values()].sort((a, b) => b[1] - a[1])[0];
      if (top) sp = { ...top[0], habitat: top[2] };
    }
    if (!sp) {
      if (!this.canLive(x, y)) return null;
      const lin = lineageAt(this.seed, x + 0.5, y + 0.5);
      sp = { ...speciesInfo(lin.species, lin.pod, lin.variant), habitat: habitatName(lin) };
    }
    if (sp.id === 'human') return null;
    return { ...sp, notYet: Y + this.drift(x, y, Y) < -300000 };
  }
  federation(gx, gy, Y = this.year) { return federationAt(this.seed, gx, gy, Y); }

  /**
   * What Big Earth's large-scale patterns say about sheet (x, y), revealed or
   * not, at its centre. Nothing is generated (no geography, no history), so it
   * is cheap enough, tens of microseconds, to map thousands of unrevealed worlds.
   * A revealed sheet agrees with it in the large: its planet, its climate, the
   * lineage most of its peoples belong to, its era and its federations.
   * @returns {{x: number, y: number, planet: 'earth'|'ocean'|'small'|'gap'|'void',
   *   law: {id: string, name: string} | null, look: {id: string, name: string} | null,
   *   water: boolean, life: boolean,
   *   dT: number, climate: string | null, shift: number,
   *   pod: number, sapient: boolean, tech: number,
   *   lineage: {id: string, name: string, plural: string, hue: number} | null,
   *   federation: string | null}}
   *   planet: what kind of planet it is (see planet.js), void if its universe
   *   has none; law: how its universe's physics differs from Terra's, if it
   *   does (see physics.js); look: how it looks strange, if it does (plant
   *   colours count only where something grows); water, life: whether its
   *   physics allows them;
   *   dT: mean warming against Terra, its orbit and physics included; climate: its name, as climate(x, y)
   *   gives it (null on a small world and the Gap, which have no air);
   *   shift: years ahead (+) or behind (-) Terra;
   *   pod: years since its history parted from Terra's; lineage: the one that
   *   becomes sapient here (null on snowball and Venusian worlds, small worlds,
   *   the Gap, and wherever the physics allows no life); sapient: whether it has by 2000 CE; tech: the technology
   *   its era supports (0 if not sapient); federation: id of the interworld
   *   federation holding the sheet's centre
   */
  survey(x, y) {
    const gx = x + 0.5, gy = y + 0.5, Y = this.year;
    const p = planetAt(this.seed, x, y);
    const air = habitable(p);
    const dT = this.world.atlas.climateAt(gx, gy) + p.dT;
    const lin = lineageAt(this.seed, gx, gy);
    const shift = eraShift(this.seed, gx, gy, Y);
    const E = Y + shift;
    const alive = air && p.physics.life && dT > -35 && dT < 120;
    const sapient = alive && E >= -300000;
    let lineage = null;
    if (alive) {
      const sp = speciesInfo(lin.species, lin.pod, lin.variant);
      lineage = { id: sp.id, name: sp.name, plural: sp.plural, hue: sp.hue };
    }
    return {
      x, y, planet: p.kind, dT, climate: air ? climateName(dT) : null, shift, pod: lin.pod, sapient, lineage,
      law: p.physics.law ? { id: p.physics.law, name: LAWS[p.physics.law].name } : null,
      look: p.physics.look && (alive || !PIGMENTS.includes(p.physics.look)) ? { id: p.physics.look, name: LOOK_NAMES[p.physics.look] } : null,
      water: p.physics.water, life: p.physics.life,
      tech: sapient ? techCap(E) * development(this.seed, gx, gy, Y) : 0,
      federation: sapient && E >= FED_ERA ? (federationAt(this.seed, gx, gy, Y)?.id ?? null) : null,
    };
  }

  /** RGBA pixels of a sheet in a map mode (see render.js), or null if unrevealed. */
  raster(x, y, mode = 'political', { Y = this.year, focus = 0, out } = {}) {
    const st = this.stateAt(x, y, Y);
    if (!st) return null;
    return rasterTile(this.world, x, y, st.snap, Y, mode, { focus, out });
  }

  positions() { return [...this.world.positions()]; }
  key(x, y) { return posKey(x, y); }
}
