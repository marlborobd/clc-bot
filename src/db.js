const fs = require('fs');
const path = require('path');
const DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'db.json');

const defaults = () => ({
  cfg: { roles: {}, channels: {}, msgs: {} },
  teams: {},
  players: {},
  free: {},
  offers: {},
  matches: [],
  settings: { maxTeams: 16, minRoster: 5, maxRoster: 10, lockAt: '2026-12-24T23:59:00+02:00', tz: '+02:00' },
  seq: { team: 0, offer: 0, match: 0 },
});

let data = null;
let timer = null;

function flush() {
  if (!data) return;
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, FILE);
}
function save() {
  clearTimeout(timer);
  timer = setTimeout(flush, 300);
}
function load() {
  fs.mkdirSync(DIR, { recursive: true });
  try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { data = defaults(); }
  const d = defaults();
  for (const k of Object.keys(d)) if (data[k] === undefined) data[k] = d[k];
  for (const k of Object.keys(d.settings)) if (data.settings[k] === undefined) data.settings[k] = d.settings[k];
  flush();
  const n = Object.keys(data.teams).length;
  console.log(`Date: ${FILE} · echipe salvate: ${n}${process.env.DATA_DIR ? '' : ' · ATENTIE: DATA_DIR lipseste, datele se pierd la redeploy'}`);
  return data;
}
process.on('SIGTERM', () => { flush(); process.exit(0); });
process.on('SIGINT', () => { flush(); process.exit(0); });

module.exports = { load, save, flush, file: FILE, get db() { return data; } };
