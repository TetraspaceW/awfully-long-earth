import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BIG_BANG, LAWS, LAWS_ERA, LOOKS, PIGMENTS, TERRA_PHYSICS, VACUUM_ERA, physicsNote } from '../../src/physics.js';
import { alive, planetAt, planetName, planetNote } from '../../src/planet.js';
import { BIOME, LATTICE_HEX, LOOK, SURFACE, buildSheet, cellBiome, seaState } from '../../src/geo/index.js';
import { hexAt } from '../../src/core/util.js';
import { globalX, globalY } from '../../src/core/frame.js';
import { World } from '../../src/world/world.js';
import { buildTerra } from '../../src/terra.js';
import { generateTile } from '../../src/history/index.js';
import { CELLS, H, W } from '../../src/core/frame.js';

// cells away from the sheet's edges, where the neighbouring worlds blend in
const EDGE = 24;
const inner = (k) => { const i = k % W, j = (k / W) | 0; return i >= EDGE && i < W - EDGE && j >= EDGE && j < H - EDGE; };

// Every sheet sampled on rings out from Terra in seed 20000; the first found
// under each law, and the first that is also an Earth (not a Gap, an ocean or
// a small world).
const sampled = [], coords = [];
const first = new Map(), firstEarth = new Map();
for (let r = 300; r < 6000; r += 97) for (let a = 0; a < 60; a++) {
  const x = Math.round(r * Math.cos(a)), y = Math.round(r * Math.sin(a));
  const p = planetAt(20000, x, y);
  sampled.push(p); coords.push([x, y]);
  if (p.physics.law && !first.has(p.physics.law)) first.set(p.physics.law, [x, y, p]);
  if (p.physics.law && p.kind === 'earth' && !firstEarth.has(p.physics.law)) firstEarth.set(p.physics.law, [x, y, p]);
}
const VACUA = ['weakless', 'void', 'crunch', 'plasma', 'quarks', 'helium', 'starless', 'burnt', 'radiant', 'strange'];
const FILLED = ['plasma', 'quarks', 'strange'];
const OTHER_LAWS = ['dimensions', 'atomless', 'lattice'];

test('this side of the Big Bang, physics is Terra\'s; past ten times its age, never', () => {
  assert.equal(planetAt(20000, 0, 0).physics, TERRA_PHYSICS);
  let before = 0, after = 0;
  for (const p of sampled) {
    if (p.pod < BIG_BANG) { before++; assert.equal(p.physics.law, '', `a law at ${p.pod} years`); }
    if (p.pod > 10 * BIG_BANG) { after++; assert.notEqual(p.physics.law, '', `Terra's physics at ${p.pod} years`); }
  }
  assert.ok(before > 1000 && after > 300, `${before} worlds this side, ${after} far beyond`);
});

test('the physics differs by stages: constants, then other vacua, then other laws', () => {
  for (const law of Object.keys(LAWS)) assert.ok(first.has(law), `no ${law} universe found`);
  for (const p of sampled) {
    if (VACUA.includes(p.physics.law)) assert.ok(p.pod > VACUUM_ERA, `${p.physics.law} at ${p.pod} years`);
    if (OTHER_LAWS.includes(p.physics.law)) assert.ok(p.pod > LAWS_ERA, `${p.physics.law} at ${p.pod} years`);
  }
  // some universes at every stage can hold life
  for (const law of ['tuned', 'weakless']) assert.ok(alive(first.get(law)[2]) || first.get(law)[2].kind === 'gap' || first.get(law)[2].kind === 'small');
  for (const law of ['carbonless', 'oxygenless', 'helium', 'radiant', 'lattice']) assert.ok(!alive(first.get(law)[2]));
  assert.ok(first.get('crunch')[2].dT > 140, 'a collapsing universe is a furnace');
  for (const p of sampled) if (p.physics.law === 'burnt') assert.ok(p.dT < -200, 'a dead star leaves a world frozen, whatever its orbit');
  for (const law of ['void', 'starless', 'dimensions', 'atomless', ...FILLED]) assert.equal(first.get(law)[2].kind, 'void');
});

test('every law is described, and an empty universe by its physics alone', () => {
  for (const [law, [, , p]] of first) {
    const note = physicsNote(p.physics);
    assert.ok(note && note.length > 80, law);
    assert.ok(planetNote(p).startsWith(note), `${law}: the physics comes first`);
    if (p.kind === 'void') assert.equal(planetNote(p), note);
  }
});

test('other physics shapes the geography: empty space, dry rock, bare rock', () => {
  const sheet = (law) => { const [x, y] = (firstEarth.get(law) || first.get(law)); return [x, y, buildSheet(20000, x, y)]; };
  // no planets: empty space, with no land and no provinces
  const [, , empty] = sheet('void');
  assert.equal(empty.regions.length, 0);
  for (let k = 0; k < CELLS; k++) if (inner(k)) assert.equal(seaState(empty, k, 2000), 'empty');
  // no water: dry basins and barren rock
  const [, , dry] = sheet('helium');
  let land = 0;
  for (let k = 0; k < CELLS; k++) {
    if (!inner(k)) continue;
    if (dry.elev[k] < 0) assert.equal(seaState(dry, k, 2000), 'basin');
    else { land++; assert.equal(cellBiome(dry, k, 2000), BIOME.BARREN); }
  }
  assert.ok(land > 0);
  // no life: seas and air, but bare rock or ice, and no one
  const [dx, dy, dead] = sheet('carbonless');
  let seas = 0;
  for (let k = 0; k < CELLS; k++) {
    if (!inner(k)) continue;
    const b = cellBiome(dead, k, 2000);
    if (b === BIOME.OCEAN) { seas++; assert.notEqual(seaState(dead, k, 2000), 'basin'); } else assert.ok([BIOME.BARE, BIOME.ICE, BIOME.SCORCHED].includes(b), `biome ${b}`);
  }
  assert.ok(seas > 0);
  const w = new World(20000);
  buildTerra(w);
  for (const [x, y] of [[dx, dy], first.get('void')]) {
    const h = generateTile(w, x, y);
    assert.ok(h.snaps[4].culture.every((c) => c === 0), `people on ${x},${y}`);
  }
});

test('some universes look strange: other plant colours, carbon, glowing seas, crystal', () => {
  const seen = new Set(sampled.map((p) => p.physics.look));
  for (const look of Object.keys(LOOKS)) assert.ok(seen.has(look), `no ${look} world found`);
  for (const p of sampled) {
    const { law, look } = p.physics;
    // plants take other colours only under a universe's own starlight
    if (PIGMENTS.includes(look)) assert.ok(['tuned', 'weakless'].includes(law), `${look} plants under ${law}`);
    if (law === 'oxygenless') assert.equal(look, 'carbon');
    if (law === 'radiant' || law === 'lattice') assert.equal(look, law);
    if (!law) assert.equal(look, '');
  }
  // the planet's note says what colour its plants are, where any grow
  const pigmented = sampled.filter((p) => PIGMENTS.includes(p.physics.look));
  const living = pigmented.find((p) => alive(p)), lifeless = pigmented.find((p) => !alive(p));
  assert.match(planetNote(living), /Its plants are/);
  if (lifeless) assert.doesNotMatch(planetNote(lifeless), /Its plants are/);
});

test('strange looks shape the geography: tar, glowing seas, faceted land', () => {
  const earths = (law) => { const out = []; for (let r = 300; r < 6000 && out.length < 8; r += 97) for (let a = 0; a < 60; a++) {
    const x = Math.round(r * Math.cos(a)), y = Math.round(r * Math.sin(a));
    const p = planetAt(20000, x, y);
    if (p.physics.law === law && p.kind === 'earth') out.push([x, y]);
  } return out; };
  // a carbon world: tar in its basins, graphite on its land
  const [cx, cy] = earths('oxygenless')[0];
  const carbon = buildSheet(20000, cx, cy);
  let tar = 0;
  for (let k = 0; k < CELLS; k++) {
    if (!inner(k)) continue;
    assert.equal(carbon.look[k], LOOK.carbon);
    if (carbon.elev[k] < 0) { tar++; assert.equal(seaState(carbon, k, 2000), 'tar'); }
    else assert.equal(carbon.surface[k], SURFACE.DRY);
  }
  assert.ok(tar > 0);
  // a radioactive world: its liquid seas glow, though frozen or boiled ones do not
  let glowing = 0;
  for (const [x, y] of earths('radiant')) {
    const g = buildSheet(20000, x, y);
    for (let k = 0; k < CELLS; k++) {
      if (!inner(k) || cellBiome(g, k, 2000) !== BIOME.OCEAN) continue;
      const sea = seaState(g, k, 2000);
      assert.ok(['glowing', 'ice', 'dry'].includes(sea), sea);
      if (sea === 'glowing') glowing++;
    }
  }
  assert.ok(glowing > 0, 'no glowing sea found');
  // a crystal world: land in terraces, flat across each hexagon
  const [lx, ly] = earths('lattice')[0];
  const crystal = buildSheet(20000, lx, ly);
  const byHex = new Map();
  let land = 0;
  for (let k = 0; k < CELLS; k++) {
    if (!inner(k) || crystal.elev[k] <= 0) continue;
    land++;
    const step = crystal.elev[k] / 0.07 - 0.5;   // elevations are stored as float32
    assert.ok(Math.abs(step - Math.round(step)) < 1e-5, `elevation ${crystal.elev[k]} off the terraces`);
    const [, , q, r] = hexAt(globalX(lx, k % W), globalY(ly, (k / W) | 0), LATTICE_HEX);
    const key = `${q},${r}`;
    if (byHex.has(key)) assert.equal(crystal.elev[k], byHex.get(key));
    else byHex.set(key, crystal.elev[k]);
  }
  assert.ok(land > 20, `${land} land cells`);
});

test('a look runs on across a sheet edge, its border ragged but unbroken', () => {
  // find a strange-looking sheet beside one that looks otherwise
  let pair = null;
  for (let r = 300; r < 6000 && !pair; r += 97) for (let a = 0; a < 60 && !pair; a++) {
    const x = Math.round(r * Math.cos(a)), y = Math.round(r * Math.sin(a));
    const A = planetAt(20000, x, y), B = planetAt(20000, x + 1, y);
    if (A.physics.look && B.physics.look !== A.physics.look && A.kind === 'earth' && B.kind === 'earth') pair = [x, y];
  }
  const [x, y] = pair;
  const a = buildSheet(20000, x, y), b = buildSheet(20000, x + 1, y);
  let agree = 0;
  for (let j = 0; j < H; j++) if (a.look[j * W + W - 1] === b.look[j * W]) agree++;
  assert.ok(agree > 0.8 * H, `looks agree on ${agree} of ${H} cells across the edge`);
  // deep inside, each sheet keeps its own look
  const mid = (H >> 1) * W + (W >> 1);
  assert.equal(a.look[mid], LOOK[planetAt(20000, x, y).physics.look]);
  assert.equal(b.look[mid], LOOK[planetAt(20000, x + 1, y).physics.look]);
});

test('some universes with no planets are filled: plasma, quarks, strange matter', () => {
  for (const law of FILLED) {
    // one at the edge of its family, a planet to the east, and every universe
    // beside it with no planets filled the same way, the nearest found
    let at = null;
    for (let r = 300; r < 12000 && !at; r += 37) for (let a = 0; a < 90 && !at; a++) {
      const x = Math.round(r * Math.cos(a)), y = Math.round(r * Math.sin(a));
      if (planetAt(20000, x, y).physics.law !== law || ['gap', 'void'].includes(planetAt(20000, x + 1, y).kind)) continue;
      let ok = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const n = planetAt(20000, x + dx, y + dy);
        if (n.kind === 'void' && n.physics.look !== law) ok = false;
      }
      if (ok) at = [x, y];
    }
    assert.ok(at, `no ${law} universe among planets`);
    const [x, y] = at, p = planetAt(20000, x, y);
    assert.equal(planetName(p), LOOKS[law][0].toUpperCase() + LOOKS[law].slice(1));
    // what fills it runs right to the edge of its space, with no empty gaps
    const g = buildSheet(20000, x, y);
    let filled = 0;
    for (let k = 0; k < CELLS; k++) {
      if (g.surface[k] !== SURFACE.VOID) continue;
      filled++;
      assert.equal(seaState(g, k, 2000), law);
    }
    assert.ok(filled > CELLS / 2);
    assert.equal(g.regions.length, 0);
    // a hot sea scorches its neighbours' edges, past the point where rock glows
    const east = buildSheet(20000, x + 1, y);
    let hottest = -Infinity;
    for (let j = EDGE; j < H - EDGE; j++) hottest = Math.max(hottest, east.temp[j * W]);
    if (law === 'strange') assert.ok(hottest < 100, `${hottest} °C beside a cold sea`);
    else assert.ok(hottest > 525, `only ${hottest} °C beside a ${law} sea`);
  }
});

test('universes come in families: neighbouring worlds mostly share their physics', () => {
  let pairs = 0, same = 0, apart = 0, apartSame = 0;
  for (const [s, p] of sampled.entries()) {
    if (!p.physics.law) continue;
    const [x, y] = coords[s];
    const n = planetAt(20000, x + 1, y), far = planetAt(20000, x + 2000, y);
    if (n.physics.law) { pairs++; if (n.physics.law === p.physics.law) same++; }
    if (far.physics.law) { apart++; if (far.physics.law === p.physics.law) apartSame++; }
  }
  assert.ok(pairs > 300 && same / pairs > 0.85, `${same} of ${pairs} neighbours share their physics`);
  // but not across thousands of sheets
  assert.ok(apartSame / apart < 0.4, `${apartSame} of ${apart} worlds 2,000 sheets apart share it`);
});
