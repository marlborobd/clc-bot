const assert = require('assert');
const L = require('./logic');

// 16 echipe, 4 urne, 4 ligi
const leagues = ['A', 'B', 'C', 'D'];
const teams = {};
for (let i = 1; i <= 16; i++) teams[i] = { id: i, name: 'T' + i, tag: 'T' + i, league: leagues[i % 4], status: 'approved' };
const pots = [0, 1, 2, 3].map((p) => [1, 2, 3, 4].map((k) => teams[p * 4 + k]));

for (let run = 0; run < 200; run++) {
  const rounds = L.drawLeague(pots);
  assert.strictEqual(rounds.length, 4);
  const opp = {};
  rounds.forEach((r) => {
    assert.strictEqual(r.length, 8);
    const seen = new Set();
    r.forEach(([a, b]) => {
      assert.ok(!seen.has(a.id) && !seen.has(b.id), 'echipă de două ori în aceeași etapă');
      seen.add(a.id); seen.add(b.id);
      (opp[a.id] = opp[a.id] || []).push(b.id);
      (opp[b.id] = opp[b.id] || []).push(a.id);
    });
    assert.strictEqual(seen.size, 16);
  });
  Object.entries(opp).forEach(([id, o]) => {
    assert.strictEqual(o.length, 4);
    assert.strictEqual(new Set(o).size, 4, 'adversar repetat pentru echipa ' + id);
    // un adversar din fiecare urnă
    assert.strictEqual(new Set(o.map((x) => Math.floor((x - 1) / 4))).size, 4, 'nu e câte unul din fiecare urnă');
  });
}

// clasament
const ms = [
  { stage: 'liga', home: 1, away: 2, hs: 3, as: 1, done: true },
  { stage: 'liga', home: 3, away: 4, hs: 2, as: 2, done: true },
  { stage: 'liga', home: 1, away: 3, hs: 0, as: 1, done: true },
];
const st = L.standings(teams, ms);
assert.strictEqual(st[0].id, 3); // 4 puncte, DG +1
assert.strictEqual(st[0].P, 4);
assert.strictEqual(st.find((x) => x.id === 1).P, 3);
assert.strictEqual(st.length, 16);

// program
const mm = [];
let id = 1;
L.drawLeague(pots).forEach((r, ri) => r.forEach(([a, b]) => mm.push({ id: id++, stage: 'liga', round: ri + 1, home: a.id, away: b.id })));
L.scheduleLeague(mm, L.parseDateTime('2026-12-26', '18:00', '+02:00'), 30);
const r1 = mm.filter((m) => m.round === 1).map((m) => m.time);
assert.strictEqual(new Set(r1).size, 4); // 4 intervale, 2 meciuri în paralel
assert.strictEqual(mm.find((m) => m.round === 2).time.slice(0, 10), '2026-12-27');

// eliminatorii
assert.deepStrictEqual(L.quarterPairs(st.concat([]).slice(0, 8).map((x, i) => ({ id: i + 1 }))), [[1, 8], [2, 7], [3, 6], [4, 5]]);
assert.strictEqual(L.winnerOf({ done: true, hs: 1, as: 1, pen: 9, home: 1, away: 2 }), 9);

// poreclă
assert.strictEqual(L.nickname('Mario', 'ABC'), '[CLC|ABC] Mario');
assert.strictEqual(L.nickname('[CLC] Mario', null), '[CLC] Mario');
assert.ok(L.nickname('x'.repeat(50), 'ABCD').length <= 32);
console.log('OK: toate testele au trecut');
