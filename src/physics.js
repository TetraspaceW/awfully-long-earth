// What laws of nature a sheet's universe runs on. A world's point of divergence
// (macro.js) says how long ago its history parted from Terra's. Past 13.8
// billion years, the age of Terra's universe, it parted before there was a
// universe to part in.
//
// So the worlds out there are other universes. In eternal inflation, Terra's
// universe is one bubble that formed in an inflating false vacuum, which goes on
// forming others; a world that parted before the Big Bang lies in another bubble.
// In the string landscape each bubble settles into one of a vast number of
// vacua, each with its own constants of nature, and bubbles form within bubbles,
// each a step across the landscape. One that formed near ours in the parent's
// history is a few steps away, with constants close to ours; reaching further
// back crosses more steps and lands further away. So the physics differs by
// degrees, in three stages, each spreading out over a factor of ten or a hundred
// in how far back a world parted:
//
//   BIG_BANG     The constants are a little off Terra's, by a percent or so.
//                Chemistry works as it does on Terra, but stars burn a little
//                hotter or cooler, and the nuclear resonance by which stars make
//                carbon (the Hoyle state) can miss, either way: shifts this small
//                cut carbon or oxygen a hundredfold (Oberhummer et al. 2000).
//                Without carbon nothing lives; without oxygen there is no water.
//   VACUUM_ERA   Another vacuum: the same kinds of particles and forces, in quite
//                different strengths. These are the fine-tuning literature's
//                universes: no weak force, yet stars and life (Harnik, Kribs and
//                Perez 2006); dark energy too strong for galaxies to form
//                (Weinberg 1987), or negative, so the universe is falling back
//                together; a strong force a few percent stronger, binding the
//                diproton so that the Big Bang burned the hydrogen (Dyson 1971),
//                or weaker, so the deuteron comes apart and no star can light;
//                gravity so strong that the stars burned out long ago; a weak
//                force so strong that everything is radioactive. A collapsing
//                universe late in its fall, whose sky has grown hotter than its
//                stars and boiled them into plasma; or in its last microseconds,
//                hot enough to melt protons into a sea of quarks and gluons.
//                Strange matter more stable than nuclei (Bodmer 1971, Witten
//                1984), which over the ages eats every star and planet.
//   LAWS_ERA     Other laws altogether: more or fewer dimensions of space, in
//                which no orbit or atom is stable (Ehrenfest 1917, Tegmark 1997),
//                or a Higgs field strong enough that protons decay and no atom
//                forms (Agrawal et al. 1998), or space with a grain to it.
//
// Some universes look strange, too (`look`, drawn by geo and render.js): plants
// in other colours, their pigments tuned to starlight that isn't the Sun's (as
// Kiang 2007 worked out for other stars: black under dim red ones); carbon
// worlds of graphite, diamond and tar (Kuchner and Seager 2005); seas glowing
// with Cherenkov light; crystal worlds faceted along space's grain. And where a
// universe has no planets, its space may be filled: with stellar plasma, a
// quark sea, or strange matter.
//
// Some universes at every stage can still hold life. The odds of each outcome
// grow with the point of divergence. The stages' spacing is a choice, made so
// they spread across the plane: other constants start about a thousand sheets
// out, other vacua a few thousand, other laws ten thousand or so.
//
// Universes come in families, as lineages do (species.js). Bubbles that formed
// near one another in their parent's history descend from the same branch of
// the landscape, so neighbouring worlds share their physics: each stage's draws
// are made once per region, not per sheet, and a region's physics holds
// wherever its worlds parted far enough back. The deeper the stage, the older
// the branch and the wider its region (STAGE_REGION), so families nest: other
// laws over regions a thousand sheets across, other vacua within them, other
// constants within those. Regions' borders wander, and inside a region the line
// where its physics begins follows the point of divergence, ragged as that is.

import { logRamp, pick } from './core/util.js';
import { field, regionOf, u01 } from './macro.js';

export const BIG_BANG = 1.38e10;     // the age of Terra's universe
export const VACUUM_ERA = 1.38e12;   // other vacua, spread out by 100 times this
export const LAWS_ERA = 1e17;        // other laws, spread out by 1000 times this
// sheets across a family of universes, by stage
export const STAGE_REGION = { constants: 150, vacuum: 400, laws: 1000 };

/**
 * @typedef {object} Physics
 * @property {string} law       '' for Terra's physics; else a key of LAWS
 * @property {number} dT        warming it brings, deg C: hotter or cooler stars, a
 *                              blueshifted sky, a dead star
 * @property {boolean} planets  whether there are stars and planets at all
 * @property {boolean} water    whether there is water
 * @property {boolean} life     whether its chemistry allows life
 * @property {string} look      '' for Terra's; else a key of LOOKS: how it looks strange
 * @property {number|null} heat deg C of what fills its space where there are no
 *                              planets; null for nothing (empty, near absolute zero)
 */

/** @type {Physics} */
export const TERRA_PHYSICS = Object.freeze({ law: '', dT: 0, planets: true, water: true, life: true, look: '', heat: null });

// Each stage's outcomes and odds. '' falls through to the stage before.
const CONSTANTS = [['carbonless', 0.25], ['oxygenless', 0.2], ['tuned', 0.55]];
const VACUA = [
  ['weakless', 0.15], ['void', 0.12], ['crunch', 0.08], ['plasma', 0.06], ['quarks', 0.06], ['helium', 0.08],
  ['starless', 0.07], ['burnt', 0.08], ['radiant', 0.08], ['strange', 0.07], ['', 0.15],
];
const LAWS_TABLE = [['dimensions', 0.2], ['atomless', 0.12], ['lattice', 0.15], ['', 0.53]];

// Strange looks, with a short name for each. The plant colours show only where
// something grows.
export const LOOKS = {
  purple: 'purple plants', black: 'black plants', red: 'red plants', blue: 'blue plants', gold: 'golden plants',
  carbon: 'graphite, diamond and tar', radiant: 'glowing seas', lattice: 'crystal facets',
  plasma: 'a sea of plasma', quarks: 'a sea of quarks and gluons', strange: 'a sea of strange matter',
};
export const PIGMENTS = ['purple', 'black', 'red', 'blue', 'gold'];
// What fills a universe with no planets, where anything does, and how hot it is
// (deg C): plasma as hot as the Sun's surface; quarks melted free at over two
// trillion degrees; strange matter cold.
export const MEDIA = ['plasma', 'quarks', 'strange'];
export const MEDIUM_TEMP = { plasma: 5500, quarks: 2e12, strange: -270 };
// what the hot seas scorch their neighbours' edges with: the Sun's surface,
// as hot as the plasma (the quark sea is far hotter still)
const SCORCH = MEDIUM_TEMP.plasma;
// how often a livable universe's plants differ, and in what colour: under a
// universe's own starlight, any; under weakless dim stars, mostly dark
const PIGMENT_ODDS = {
  tuned: [0.3, [['purple', 0.3], ['red', 0.2], ['blue', 0.2], ['gold', 0.15], ['black', 0.15]]],
  weakless: [0.6, [['black', 0.45], ['red', 0.35], ['purple', 0.2]]],
};

const BUBBLE = 'Its universe began in another bubble of the inflating vacuum, before Terra\'s did';
const VACUUM = 'Its universe settled into another vacuum';
const OTHER = 'Its universe\'s laws are other than Terra\'s altogether';
const deg = (dT) => `${Math.abs(Math.round(dT))} °C`;

// What each law does, a short name, and a description. dT(s, u): s is how far
// constants have wandered (0 to 1 over the first stage), u a uniform draw.
export const LAWS = {
  tuned: {
    name: 'constants a little off Terra\'s',
    dT: (s, u) => s * 18 * (2 * u - 1),
    note: (ph) => `${BUBBLE}, and its constants of nature are a little off Terra's. Chemistry works as it does on Terra${Math.abs(ph.dT) < 1 ? '.'
      : `, but its stars burn a little ${ph.dT > 0 ? 'hotter' : 'cooler'}, ${deg(ph.dT)} ${ph.dT > 0 ? 'warmer' : 'colder'} for this world.`}`,
  },
  carbonless: {
    name: 'stars that make no carbon', life: false,
    note: () => `${BUBBLE}, with constants a little off Terra's: enough that the nuclear resonance by which stars make carbon misses. Its stars made almost no carbon, so its planets can have seas and air, but nothing lives.`,
  },
  oxygenless: {
    name: 'stars that make no oxygen', water: false, life: false,
    look: 'carbon',
    note: () => `${BUBBLE}, with constants a little off Terra's: enough that its stars, making carbon too readily, burned almost none of it on into oxygen. Without oxygen there is no water: its planets are carbon worlds of graphite glittering with diamond, their basins pooled with tar, and nothing lives.`,
  },
  weakless: {
    name: 'no weak force',
    dT: (s, u) => -(5 + 25 * u),
    note: () => `${VACUUM}, with no weak force at all. Nothing is radioactive and there are no neutrinos, and its stars, burning deuterium, are small and dim. Life can arise all the same.`,
  },
  void: {
    name: 'no galaxies, no stars', planets: false,
    note: () => `${VACUUM}, whose dark energy is far stronger than Terra's: space flew apart before gas could fall together, and no galaxy, star or planet ever formed. There is only darkness and a thin, cold gas.`,
  },
  crunch: {
    name: 'falling back together',
    dT: (s, u) => 150 + 750 * u,
    note: (ph) => `${VACUUM}, whose dark energy is negative: its expansion stopped, and it is falling back together. The afterglow of its Big Bang is blueshifted to a furnace's heat, ${deg(ph.dT)} hotter than Terra, and any seas have boiled away${ph.dT > 510 ? '. Its rock glows red-hot' : ''}.`,
  },
  helium: {
    name: 'no hydrogen, no water', water: false, life: false,
    note: () => `${VACUUM}, whose strong force is a few percent stronger than Terra's: enough to bind two protons together, so its Big Bang burned nearly all its hydrogen into helium. There is almost no water: its planets are dry rock, and nothing lives.`,
  },
  starless: {
    name: 'no star ever lit', planets: false,
    note: () => `${VACUUM}, whose strong force is a few percent weaker than Terra's: too weak to hold a proton and a neutron together, so hydrogen cannot fuse. No star ever lit and no planet formed; there are only dark clouds of hydrogen and helium.`,
  },
  burnt: {
    name: 'stars long burned out',
    dT: (s, u) => -(215 + 20 * u),
    note: () => `${VACUUM}, where gravity is far stronger than Terra's. Its stars were small, fierce and brief, and all burned out long ago: everything here circles a dead star in the dark, frozen solid.`,
  },
  radiant: {
    name: 'everything radioactive', life: false, look: 'radiant',
    note: () => `${VACUUM}, whose weak force is far stronger than Terra's: elements that are stable on Terra decay here, and everything is radioactive. Its seas glow blue with Cherenkov light, like a reactor's cooling pond, and nothing lives.`,
  },
  plasma: {
    name: 'collapsing, its stars boiled away', planets: false, life: false, look: 'plasma', heat: SCORCH,
    note: () => `${VACUUM}, whose dark energy is negative, and it is far into falling back together: its sky has grown hotter than its stars and boiled them away, and every planet with them. What is left is a sea of plasma, glowing like the surface of a star and churning in cells a thousand kilometres across, as the Sun's surface does.`,
  },
  quarks: {
    name: 'collapsing, in its last microseconds', planets: false, life: false, look: 'quarks', heat: SCORCH,
    note: () => `${VACUUM}, whose dark energy is negative, and it is in the last microseconds of falling back together. Everything is hotter than two trillion degrees, so hot that atoms, and then protons and neutrons, have melted into a dense sea of quarks and gluons: Terra's universe in its first microseconds, run backwards.`,
  },
  strange: {
    name: 'strange matter more stable than atoms', planets: false, life: false, look: 'strange',
    note: () => `${VACUUM}, in which strange matter, a dense soup of up, down and strange quarks, is more stable than atomic nuclei, as Bodmer and Witten wondered Terra's might be. A speck of it turns whatever it touches into more of itself, and over the ages it has eaten every star and planet: all that is left is a cold, dense sea of quarks, mirror-bright.`,
  },
  dimensions: {
    name: 'other dimensions', planets: false,
    note: () => `${OTHER}: its space does not have three dimensions. With more, no orbit and no atom is stable; with fewer, nothing complex holds together. There is nothing here to stand on, or to see.`,
  },
  atomless: {
    name: 'no atoms', planets: false,
    note: () => `${OTHER}: its Higgs field is several times stronger, so the proton outweighs the neutron and decays. There are no atoms, only a thin fog of neutrons, and nothing forms.`,
  },
  lattice: {
    name: 'space with a grain', life: false, look: 'lattice',
    note: () => `${OTHER}: its space has a grain, a lattice that light and matter feel, as some theories of quantum gravity allow. Everything grows along it, from crystals to coastlines: its land is faceted in hexagons and terraces, in colours Terra's light has no names for, and nothing lives.`,
  },
};

/**
 * The physics of sheet (x, y), whose history parted from Terra's pod years ago.
 * @returns {Physics}
 */
export function physicsFor(seed, x, y, pod) {
  if (pod < BIG_BANG) return TERRA_PHYSICS;
  // a stage's draws, shared across its region: one family of universes. The
  // place is warped first, so the regions' borders wander instead of running
  // straight.
  const draw = (stage) => {
    const size = STAGE_REGION[stage], gx = x + 0.5, gy = y + 0.5;
    const n = (t, sc) => size * (2 * field(seed, 'physics-warp' + t + stage, gx, gy, 0, Infinity, sc) - 1);
    const wx = gx + 0.35 * n('x', size / 2) + 0.12 * n('x2', size / 7);
    const wy = gy + 0.35 * n('y', size / 2) + 0.12 * n('y2', size / 7);
    const region = regionOf(seed, 'physics-' + stage, size, wx, wy);
    return (t) => u01(seed, 'physics', stage, region, t);
  };
  let law = '', u = null;
  const stage = (name, start, spread, table) => {
    if (law) return;
    const d = draw(name);
    if (d('past?') < logRamp(pod, start, spread * start)) { law = pick(table, d('law')); u = d; }
  };
  stage('laws', LAWS_ERA, 1000, LAWS_TABLE);
  stage('vacuum', VACUUM_ERA, 100, VACUA);
  stage('constants', BIG_BANG, 10, CONSTANTS);
  if (!law) return TERRA_PHYSICS;
  const L = LAWS[law];
  let look = L.look || '';
  const pigment = PIGMENT_ODDS[law];
  if (pigment && u('pigment?') < pigment[0]) look = pick(pigment[1], u('pigment'));
  return {
    law,
    dT: L.dT ? L.dT(logRamp(pod, BIG_BANG, 10 * BIG_BANG), u('dT')) : 0,
    planets: L.planets !== false, water: L.water !== false, life: L.life !== false, look, heat: L.heat ?? null,
  };
}

// A sentence or two on how this universe's physics differs from Terra's, or
// null if it doesn't.
export const physicsNote = (ph) => (ph.law ? LAWS[ph.law].note(ph) : null);
