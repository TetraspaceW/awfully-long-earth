import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BigEarth } from '../../src/engine.js';
import { World } from '../../src/world/world.js';
import { SAVE_VERSION } from '../../src/world/world.js';
import { registerMapMode, mapModes, surveyRgb } from '../../src/render.js';
import { W, H } from '../../src/core/frame.js';
import { Atlas } from '../../src/geo/index.js';

const earth = BigEarth.create({ seed: 99, ring: [[1, 0]] });

test('a new world has Terra and its starting ring', () => {
  assert.ok(earth.isRevealed(0, 0) && earth.isRevealed(1, 0));
  assert.ok(!earth.isRevealed(-1, 0));
  assert.equal(earth.year, 2000);
  assert.equal(earth.sheetName(0, 0), 'Terra');
});

test('reveal emits an event, and only for revealable sheets', () => {
  const seen = [];
  const off = earth.on('reveal', (e) => seen.push(`${e.x},${e.y}`));
  assert.equal(earth.canReveal(5, 5), false);
  assert.equal(earth.reveal(5, 5), null);
  assert.ok(earth.reveal(2, 0));
  assert.equal(earth.reveal(2, 0), null, 'cannot reveal twice');
  off();
  assert.deepEqual(seen, ['2,0']);
});

test('cell and province queries', () => {
  // somewhere in France
  const geo = earth.sheet(0, 0);
  const fr = geo.regions.find((r) => r.code === 'FRA');
  const k = Math.round(fr.cy) * W + Math.round(fr.cx);
  const c = earth.cell(0, 0, k);
  assert.equal(c.revealed, true);
  assert.equal(earth.world.polityName(c.owner, 2000), 'France');
  assert.ok(c.pop > 0 && c.gdp > 0 && typeof c.era === 'string');
  const p = earth.province(0, 0, fr.id);
  assert.equal(p.owner, c.owner);
  const fog = earth.cell(-3, 0, 10, 10);
  assert.equal(fog.revealed, false);
  assert.ok(typeof fog.biomeName === 'string');
});

test('players, profiles, peoples and the macro layer', () => {
  const top = earth.players(2000, null, 5);
  assert.equal(top.length, 5);
  assert.ok(top[0].gdp >= top[1].gdp);
  const prof = earth.profile(earth.world.byKey('c:FRA'));
  assert.equal(prof.name, 'France');
  assert.ok(earth.peoples(1, 0).length > 0);
  assert.equal(typeof earth.climate(3, 3).name, 'string');
  assert.equal(earth.drift(0, 0), 0);
});

test('a sheet\'s planet and climate come without building its geography', () => {
  const atlas = new Atlas(20000);
  const e = new BigEarth(new World(20000, { atlas }));
  const gap = [-209, 391];   // the Gap, for this seed
  e.planet(...gap); e.climate(...gap); e.planet(5000, 5000); e.climate(5000, 5000);
  assert.equal(atlas.cache.size, 0, 'no sheet was built');
  assert.equal(e.planet(...gap).kind, 'gap');
  assert.equal(e.climate(...gap), null);
  const { name, note, ...p } = e.planet(...gap);
  assert.ok(name && note);
  assert.deepEqual(p, { ...e.sheet(...gap).planet }, 'the same planet as its geography was built with');
});

test('save and load round-trip, keeping game data in ext', () => {
  earth.world.ext.game = { turn: 3 };
  const json = earth.save();
  assert.equal(JSON.parse(json).v, SAVE_VERSION);
  const back = BigEarth.load(json);
  assert.equal(back.save(), json);
  assert.deepEqual(back.world.ext, { game: { turn: 3 } });
  assert.throws(() => World.deserialize({ v: 999 }), /unknown save version/);
  assert.throws(() => World.deserialize({ ...JSON.parse(json), v: 1 }), /unknown save version/);
  // version 2 was made on older geography, which its provinces no longer match
  assert.throws(() => World.deserialize({ ...JSON.parse(json), v: 2 }), /unknown save version/);
  // and version 3 on geography from before other physics
  assert.throws(() => World.deserialize({ ...JSON.parse(json), v: 3 }), /unknown save version/);
  // and version 4 before glowing seas and crystal worlds
  assert.throws(() => World.deserialize({ ...JSON.parse(json), v: 4 }), /unknown save version/);
  // and version 5 before seas of plasma, quarks and strange matter
  assert.throws(() => World.deserialize({ ...JSON.parse(json), v: 5 }), /unknown save version/);
  // and version 6 before universes came in families
  assert.throws(() => World.deserialize({ ...JSON.parse(json), v: 6 }), /unknown save version/);
});

test('custom map modes plug into the rasteriser', () => {
  registerMapMode({
    id: 'test-owned', label: 'Owned', legend: { kind: 'text', text: 'test' },
    paint: (rgb, { snap, r }) => (snap.owner[r] ? [255, 0, 0] : rgb),
  });
  assert.ok(mapModes().some((m) => m.id === 'test-owned'));
  const px = earth.raster(0, 0, 'test-owned');
  assert.equal(px.length, W * H * 4);
  let red = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i] === 255 && px[i + 1] === 0 && px[i + 2] === 0) red++;
  assert.ok(red > 1000);
  assert.equal(earth.raster(-7, 0), null, 'unrevealed sheets have no raster');
  assert.throws(() => earth.raster(0, 0, 'no-such-mode'));
});

test('saves from before the home fix load with sane homes', () => {
  const d = JSON.parse(earth.save());
  const p = d.polities.find((q) => !q.earth && q.capital);
  p.home = [[1.5, 0.5], [1.6, 0.4]];
  d.cultures[d.cultures.length - 1].home = [[1, 2]];
  const w = World.deserialize(d);
  assert.equal(w.polities.get(p.id).home, `${p.capital.x},${p.capital.y}`);
  assert.ok(![...w.cultures.values()].some((c) => Array.isArray(c.home)));
});

test('generated states and peoples record their home sheet', () => {
  for (const r of [...earth.world.polities.values(), ...earth.world.cultures.values()]) {
    if (r.home != null) assert.match(r.home, /^-?\d+,-?\d+$/);
  }
});

test('the survey describes any sheet without generating it', () => {
  const far = BigEarth.create({ seed: 20000, ring: [] });
  const terra = far.survey(0, 0);
  assert.equal(terra.dT, 0);
  assert.equal(terra.shift, 0);
  assert.equal(terra.lineage.id, 'human');
  assert.ok(terra.sapient && terra.tech > 9 && !terra.federation);
  // far out, for this seed: a world of fish people in an interworld federation,
  // a Venusian world where nothing can become sapient, and one whose lineage
  // has not become sapient yet
  const fish = far.survey(-334, 170);
  assert.equal(fish.lineage.id, 'fish');
  assert.ok(fish.sapient && fish.federation);
  const venus = far.survey(700, -300);
  assert.equal(venus.climate, 'Runaway greenhouse (Venusian)');
  assert.ok(!venus.lineage && !venus.sapient && venus.tech === 0);
  const early = far.survey(324, 505);
  assert.ok(early.lineage && !early.sapient);
  assert.ok(!terra.law && !fish.law && !early.law, 'Terra\'s physics, this side of the Big Bang');
  // past Earth's formation, other planets (see planet.js): the Gap and a small
  // world have no climate and nothing living on them, and look the same in
  // every map mode
  const gap = far.survey(-333, 170), small = far.survey(-253, 379), ocean = far.survey(-175, 421);
  assert.deepEqual([fish.planet, gap.planet, small.planet, ocean.planet], ['earth', 'gap', 'small', 'ocean']);
  for (const s of [gap, small]) {
    assert.ok(s.climate === null && !s.lineage && !s.sapient && !s.federation && s.tech === 0);
    assert.equal(new Set(mapModes().map((m) => String(surveyRgb(m.id, s)))).size, 1);
  }
  assert.equal(far.climate(-333, 170), null);
  // past the Big Bang, other physics (see physics.js): stars that make no
  // carbon leave seas and air but nothing alive; where no planets form, empty
  // space, the same in every mode
  const dead = far.survey(-283, 416), empty = far.survey(0, 1114);
  assert.equal(dead.law.id, 'carbonless');
  assert.ok(dead.climate && dead.water && !dead.life && !dead.lineage && !dead.sapient);
  assert.equal(far.lineage(-283, 416), null);
  assert.equal(empty.planet, 'void');
  assert.ok(empty.law && !empty.climate && !empty.lineage);
  assert.equal(new Set(mapModes().map((m) => String(surveyRgb(m.id, empty)))).size, 1);
  assert.equal(ocean.dT, far.climate(-175, 421).dT, 'its orbit counted as the engine counts it');
  // it agrees with the engine's other queries, and generates nothing
  assert.equal(venus.dT, far.climate(700, -300).dT);
  assert.equal(fish.shift, far.drift(-334, 170));
  assert.equal(fish.pod, far.divergence(-334, 170));
  assert.equal(far.world.tiles.size, 2, 'only Terra\'s own record');
  // every map mode can colour it; modes without a survey colour show the climate
  for (const m of mapModes()) {
    const rgb = surveyRgb(m.id, fish);
    assert.equal(rgb.length, 3);
    assert.ok(rgb.every((v) => v >= 0 && v <= 255));
  }
  assert.deepEqual(surveyRgb('test-owned', venus), surveyRgb('terrain', venus));
});

test('an expedition reveals a sheet anywhere, and its neighbours can follow', () => {
  const far = BigEarth.create({ seed: 20000, ring: [] });
  const seen = [];
  far.on('reveal', (e) => seen.push(e));
  assert.equal(far.canReveal(-334, 170), false, 'not next to anything revealed');
  assert.equal(far.reveal(-334, 170), null);
  assert.ok(far.expedition(-334, 170));
  assert.equal(far.expedition(-334, 170), null, 'cannot reveal twice');
  assert.equal(seen.length, 1);
  assert.ok(seen[0].expedition && seen[0].x === -334 && seen[0].y === 170);
  // the world it finds is the one the survey promised
  assert.equal(far.lineage(-334, 170).id, far.survey(-334, 170).lineage.id);
  assert.ok(far.canReveal(-333, 170) && far.canReveal(-334, 169));
  // its eastern neighbour is the Gap: revealed like any other, with nothing on it
  assert.ok(far.reveal(-333, 170));
  assert.equal(far.sheet(-333, 170).regions.length, 0);
  const back = BigEarth.load(far.save());
  assert.ok(back.isRevealed(-334, 170) && back.isRevealed(-333, 170));
});
