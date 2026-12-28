// The explorer app's shared state, the bus its parts talk over, and DOM helpers.

import { Emitter } from '../core/util.js';
import { speciesCss } from '../render.js';

// DOM helpers.

export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const tick = () => new Promise((r) => setTimeout(r, 0));
export const signed = (n) => `${n >= 0 ? '+' : ''}${n}`;

// Spans of years, from "1,250" to "3.4 million" to "2.1 × 10^15" (as HTML).
export function spanYears(n) {
  n = Math.abs(n);
  if (n < 1e6) return (n < 10000 ? Math.round(n / 50) * 50 : Math.round(n / 1000) * 1000).toLocaleString('en-US');
  if (n >= 1e15) { const e = Math.floor(Math.log10(n)); return `${(n / 10 ** e).toFixed(1)} × 10<sup>${e}</sup>`; }
  const [d, w] = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million']].find(([d]) => n >= d);
  return `${(n / d).toFixed(n / d < 10 ? 1 : 0)} ${w}`;
}

// Distance between sheets, in sheets.
export const sheetsApart = (ax, ay, bx, by) => Math.round(Math.hypot(ax - bx, ay - by));

// What the survey (BigEarth#survey) says about an unrevealed world, as short
// HTML phrases: its planet and physics, its climate, who lives there and their era.
export function surveyFacts(s) {
  const laws = s.law ? [`other physics: ${esc(s.law.name)}`] : [];
  if (s.planet === 'void') {
    const what = s.look ? esc(s.look.name[0].toUpperCase() + s.look.name.slice(1)) : 'Empty space';
    return [`${what}, with no stars or planets`, ...laws];
  }
  if (s.planet === 'gap') return ['The Gap, with no planet, only asteroids', ...laws];
  if (s.planet === 'small') return ['A small, airless world where nothing lives', ...laws];
  const t = Math.round(s.dT);
  const out = [`${esc(s.climate)}, ${Math.abs(t) < 1 ? 'as warm as Terra' : `${t > 0 ? '+' : '−'}${Math.abs(t)} °C against Terra`}`, ...laws];
  if (s.planet === 'ocean') out.push('an ocean world');
  if (s.look) out.push(esc(s.look.name));
  const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
  if (!s.lineage) out.push(s.life === false ? 'nothing lives here' : 'nothing can become sapient here');
  else if (!s.sapient) out.push(`${esc(cap(s.lineage.plural))}, not yet sapient`);
  else {
    out.push(esc(cap(s.lineage.plural)));
    out.push(Math.abs(s.shift) < 150 ? 'in Terra\'s era' : `${spanYears(s.shift)} years ${s.shift > 0 ? 'ahead of' : 'behind'} Terra`);
  }
  if (s.federation) out.push('within an interworld federation');
  return out;
}

// " Neanderthal" after a people's name, unless they are human.
export function speciesTag(app, cid) {
  const sp = app.engine.speciesOf(cid);
  return sp.id === 'human' ? '' : ` <em class="species" style="color:${speciesCss(app.world, cid)}">${esc(sp.name)}</em>`;
}

// The explorer app's shared state, and the bus its parts talk over.
//
// Parts (map, panel, legend, dialogs) get the app object and never import each
// other: they change `app.state` and call app.refresh() / app.redraw(), and
// they listen on app.bus.
//
// Bus events: 'draw' (map needs redrawing), 'panel' (panel needs rerendering),
// 'mode' (map mode changed), 'invalidate' (cached map images are stale: a new world),
// 'toast' (message), 'world' (a different world was adopted).


// cam: the map camera (map.js), shared so the panel and input agree on it
export function createApp(engine, cam) {
  const bus = new Emitter();
  const app = {
    engine,
    bus,
    state: {
      mode: 'political',
      cam,
      sel: { x: 0, y: 0 },
      nation: 0,     // polity whose profile is open
      allOpen: false, // "all states on this sheet" expanded
    },
    get world() { return engine.world; },
    get Y() { return engine.year; },
    redraw() { bus.emit('draw'); },
    refresh() { bus.emit('draw'); bus.emit('panel'); },
    toast(msg) { bus.emit('toast', msg); },
    select(x, y) { app.state.sel = { x, y }; },
    openNation(pid) { app.state.nation = pid; app.refresh(); bus.emit('panelTop'); },
    setMode(id) { app.state.mode = id; bus.emit('mode', id); app.redraw(); },

    // Reveal a sheet. Quiet reveals (a batch) skip selection and redraws.
    reveal(x, y, quiet = false) {
      if (!engine.reveal(x, y)) return false;
      if (!quiet) {
        app.select(x, y);
        app.toast(`Revealed ${engine.sheetName(x, y)}`);
        app.refresh();
      }
      return true;
    },

    // Send an expedition to any sheet, however far, and fly the map there.
    expedition(x, y) {
      if (!engine.expedition(x, y)) return false;
      app.select(x, y);
      app.state.nation = 0;
      cam.centreOn(x + 0.5, y + 0.5);
      app.toast(`The expedition reached ${engine.sheetName(x, y)}`);
      app.refresh();
      return true;
    },

    adopt(world) {
      engine.adopt(world);
      app.state.sel = { x: 0, y: 0 };
      app.refresh();
    },
  };
  // a new world makes cached images stale; a reveal only adds a sheet (no
  // other sheet's image changes), so nothing needs clearing
  engine.on('load', ({ world }) => { bus.emit('invalidate'); bus.emit('world', world); });
  return app;
}
