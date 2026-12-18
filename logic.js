// Logică pură (fără Discord): tragere, clasament, program, eliminatorii.

function shuffle(a) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const norm = (s) => (s || '').trim().toLowerCase();
const sameLeague = (a, b) => norm(a.league) && norm(a.league) === norm(b.league);

// Potrivește aleator echipele din A cu cele din B, minimizând meciurile între echipe din aceeași ligă.
function matchPots(A, B, tries = 500) {
  let best = null, bestScore = Infinity;
  for (let t = 0; t < tries; t++) {
    const p = shuffle(B);
    let s = 0;
    A.forEach((a, k) => { if (sameLeague(a, p[k])) s++; });
    if (s < bestScore) { bestScore = s; best = p; if (s === 0) break; }
  }
  return A.map((a, k) => [a, best[k]]);
}
// Împerechează 4 echipe din aceeași urnă în 2 meciuri.
function pairWithin(P, tries = 200) {
  let best = null, bestScore = Infinity;
  for (let t = 0; t < tries; t++) {
    const p = shuffle(P);
    const pairs = [[p[0], p[1]], [p[2], p[3]]];
    const s = pairs.filter(([a, b]) => sameLeague(a, b)).length;
    if (s < bestScore) { bestScore = s; best = pairs; if (s === 0) break; }
  }
  return best;
}

// pots: 4 liste a câte 4 echipe. Returnează 4 etape a câte 8 meciuri [echipaA, echipaB].
function drawLeague(pots) {
  if (pots.length !== 4 || pots.some((p) => p.length !== 4)) throw new Error('Sunt necesare 4 urne a câte 4 echipe.');
  const [P1, P2, P3, P4] = pots;
  const r = [[], [], [], []];
  pots.forEach((P) => pairWithin(P).forEach((m) => r[0].push(m)));
  r[1].push(...matchPots(P1, P2), ...matchPots(P3, P4));
  r[2].push(...matchPots(P1, P3), ...matchPots(P2, P4));
  r[3].push(...matchPots(P1, P4), ...matchPots(P2, P3));
  return r;
}

function winnerOf(m) {
  if (!m.done) return null;
  if (m.hs > m.as) return m.home;
  if (m.as > m.hs) return m.away;
  return m.pen || null;
}

function standings(teams, matches) {
  const t = {};
  Object.values(teams).filter((x) => x.status === 'approved').forEach((x) => {
    t[x.id] = { id: x.id, name: x.name, tag: x.tag, J: 0, V: 0, E: 0, I: 0, GM: 0, GP: 0, DG: 0, P: 0 };
  });
  matches.filter((m) => m.stage === 'liga' && m.done).forEach((m) => {
    const a = t[m.home], b = t[m.away];
    if (!a || !b) return;
    a.J++; b.J++;
    a.GM += m.hs; a.GP += m.as; b.GM += m.as; b.GP += m.hs;
    if (m.hs > m.as) { a.V++; b.I++; a.P += 3; }
    else if (m.hs < m.as) { b.V++; a.I++; b.P += 3; }
    else { a.E++; b.E++; a.P++; b.P++; }
  });
  Object.values(t).forEach((x) => { x.DG = x.GM - x.GP; });
  return Object.values(t).sort((x, y) => y.P - x.P || y.DG - x.DG || y.GM - x.GM || y.V - x.V || x.name.localeCompare(y.name));
}

// "2026-12-26" + "18:00" + "+02:00" -> Date
function parseDateTime(date, time, tz) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Data trebuie să fie în formatul AAAA-LL-ZZ, de exemplu 2026-12-26.');
  if (!/^\d{1,2}:\d{2}$/.test(time)) throw new Error('Ora trebuie să fie în formatul HH:MM, de exemplu 18:00.');
  const [h, m] = time.split(':');
  const d = new Date(`${date}T${h.padStart(2, '0')}:${m}:00${tz}`);
  if (isNaN(d)) throw new Error('Dată sau oră invalidă.');
  return d;
}
const DAY = 86400000;

// Etapa r (1..4) în ziua start+r-1; 2 meciuri în paralel, un interval la fiecare `interval` minute.
function scheduleLeague(matches, start, interval) {
  [1, 2, 3, 4].forEach((r) => {
    const ms = matches.filter((m) => m.stage === 'liga' && m.round === r).sort((a, b) => a.id - b.id);
    ms.forEach((m, i) => {
      m.time = new Date(start.getTime() + (r - 1) * DAY + Math.floor(i / 2) * interval * 60000).toISOString();
    });
  });
}

// Sferturi din primele 8: 1-8, 2-7, 3-6, 4-5. Un meci pe rând.
function quarterPairs(table) {
  const t = table.slice(0, 8).map((x) => x.id);
  return [[t[0], t[7]], [t[1], t[6]], [t[2], t[5]], [t[3], t[4]]];
}

const nickBase = (n) => (n || '').replace(/^\[CLC[^\]]*\]\s*/, '');
function nickname(base, tag) {
  const pre = tag ? `[CLC|${tag}] ` : '[CLC] ';
  const room = 32 - pre.length;
  return pre + nickBase(base).slice(0, Math.max(room, 1));
}

module.exports = { shuffle, drawLeague, standings, winnerOf, parseDateTime, scheduleLeague, quarterPairs, nickname, nickBase, DAY };
