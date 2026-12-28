import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BIG_BANG, LAWS, LAWS_ERA, TERRA_PHYSICS, VACUUM_ERA, physicsNote } from '../../src/physics.js';
import { alive, planetAt, planetNote } from '../../src/planet.js';
import { BIOME, buildSheet, cellBiome, seaState } from '../../src/geo/index.js';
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
const sampled = [];
const first = new Map(), firstEarth = new Map();
for (let r = 300; r < 6000; r += 97) for (let a = 0; a < 60; a++) {
  const x = Math.round(r * Math.cos(a)), y = Math.round(r * Math.sin(a));
  const p = planetAt(20000, x, y);
  sampled.push(p);
  if (p.physics.law && !first.has(p.physics.law)) first.set(p.physics.law, [x, y, p]);
  if (p.physics.law && p.kind === 'earth' && !firstEarth.has(p.physics.law)) firstEarth.set(p.physics.law, [x, y, p]);
}
const VACUA = ['weakless', 'void', 'crunch', 'helium', 'starless', 'burnt'];
const OTHER_LAWS = ['dimensions', 'atomless'];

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
  for (const law of ['carbonless', 'oxygenless', 'helium']) assert.ok(!alive(first.get(law)[2]));
  assert.ok(first.get('crunch')[2].dT > 140, 'a collapsing universe is a furnace');
  for (const p of sampled) if (p.physics.law === 'burnt') assert.ok(p.dT < -200, 'a dead star leaves a world frozen, whatever its orbit');
  for (const law of ['void', 'starless', 'dimensions', 'atomless']) assert.equal(first.get(law)[2].kind, 'void');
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
