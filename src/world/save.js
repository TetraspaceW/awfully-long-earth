// Saving and loading worlds. Geography is never saved: it is rebuilt from the
// seed. Snapshots are stored as base64 typed arrays, technology quantised to
// 1/20 of a level.
//
// To change the format, bump SAVE_VERSION and add a migration from the old
// version to MIGRATIONS; loading runs every migration in turn. A version with
// no migration is rejected.
//
// Geography is rebuilt from the seed, and saved history refers to provinces by
// index, so a change to any sheet's geography also needs a new version (with no
// migration): an older save replayed onto the new geography would put its states
// on the wrong land.
//
// Version 2: sheets exist only in the present. Version-1 saves can hold sheets
// from other millennia, so they are not loaded.
// Version 3: geography changed (other planets, turned climate belts, terrain
// matched to Terra's spectrum), so version-2 saves are not loaded.
// Version 4: other physics past the Big Bang changes far worlds' geography, so
// version-3 saves are not loaded.
// Version 5: new universes (glowing seas, crystal worlds) take some far worlds'
// places, and crystal worlds grow faceted land, so version-4 saves are not loaded.
// Version 6: seas of plasma, quarks and strange matter fill some universes with
// no planets, and take other far worlds' places, so version-5 saves are not loaded.
// Version 7: universes come in families, so far worlds' physics changed, and
// version-6 saves are not loaded.

export const SAVE_VERSION = 7;

// MIGRATIONS[v] turns a version-v save object into a version-(v+1) one.
const MIGRATIONS = {};

export function encodeWorld(world) {
  const tiles = [];
  for (const h of world.tiles.values()) {
    tiles.push({
      x: h.x, y: h.y, t: h.t, order: h.order, events: h.events, fixed: !!h.fixed,
      ...(h.sums ? { sums: h.sums } : {}),
      snaps: h.snaps.map((s) => ({ o: b64(s.owner), c: b64(s.culture), q: b64(quantTech(s.tech)) })),
    });
  }
  return {
    v: SAVE_VERSION, seed: world.seed, nextId: world.nextId, order: world.order,
    cultures: [...world.cultures.values()], polities: [...world.polities.values()], blocs: world.blocs, tiles,
    ...(world.ext && Object.keys(world.ext).length ? { ext: world.ext } : {}),
  };
}

// Fills `world` (a fresh World with the save's seed) from a save object.
export function decodeInto(world, d) {
  d = migrate(d);
  world.nextId = d.nextId; world.order = d.order;
  for (const c of d.cultures) world.addCulture(fixHome(c));
  for (const p of d.polities) world.addPolity(fixHome(p));
  world.blocs = (d.blocs || []).map(fixHome);
  world.ext = d.ext || {};
  for (const t of d.tiles) {
    world.tiles.set(`${t.x},${t.y},${t.t}`, {
      x: t.x, y: t.y, t: t.t, order: t.order, events: t.events, fixed: t.fixed,
      ...(t.sums ? { sums: t.sums } : {}),
      snaps: t.snaps.map((s) => ({
        owner: new Int32Array(unb64(s.o)), culture: new Int32Array(unb64(s.c)),
        tech: dequantTech(new Uint8Array(unb64(s.q))),
      })),
    });
  }
  return world;
}

export function parseSave(json) {
  const d = typeof json === 'string' ? JSON.parse(json) : json;
  if (!d || typeof d.v !== 'number' || d.v > SAVE_VERSION || (d.v < SAVE_VERSION && !MIGRATIONS[d.v])) {
    throw new Error('unknown save version');
  }
  return d;
}

function migrate(d) {
  while (d.v < SAVE_VERSION) d = MIGRATIONS[d.v](d);
  return d;
}

// Saves from before the fix carry every province's coordinates as `home`
// instead of the home sheet's "x,y".
function fixHome(r) {
  if (!Array.isArray(r.home)) return r;
  if (r.capital) r.home = `${r.capital.x},${r.capital.y}`;
  else delete r.home;
  return r;
}

function quantTech(t) {
  const q = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) q[i] = Math.max(0, Math.min(255, Math.round(t[i] * 20)));
  return q;
}
function dequantTech(q) {
  const t = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) t[i] = q[i] / 20;
  return t;
}

function b64(arr) {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'binary').toString('base64');
}
function unb64(s) {
  const bin = typeof atob === 'function' ? atob(s) : Buffer.from(s, 'base64').toString('binary');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}
