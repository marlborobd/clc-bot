const path = require('path');
const {
  Client, GatewayIntentBits, Partials, ChannelType, PermissionFlagsBits: P,
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const store = require('./db');
const L = require('./logic');

const TOKEN = process.env.DISCORD_TOKEN;
if (!TOKEN) { console.error('Lipsește variabila DISCORD_TOKEN.'); process.exit(1); }
store.load();
const db = () => store.db;
const save = () => store.save();

const COLOR = 0x6ec6ff;
const EPH = 64; // mesaj vizibil doar pentru cel care a apăsat
const LOGO = path.join(__dirname, '..', 'assets', 'clc-logo.png');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  partials: [Partials.GuildMember],
});

// ───────────────────────── utilitare ─────────────────────────
const G = () => (process.env.GUILD_ID ? client.guilds.cache.get(process.env.GUILD_ID) : client.guilds.cache.first());
const roleId = (k) => db().cfg.roles[k];
const chId = (k) => db().cfg.channels[k];
const chan = (k) => G()?.channels.cache.get(chId(k));
const isStaff = (m) => m.permissions.has(P.ManageGuild) || m.roles.cache.has(roleId('staff')) || m.roles.cache.has(roleId('moderator'));
const isRef = (m) => isStaff(m) || m.roles.cache.has(roleId('arbitru'));
const teamsApproved = () => Object.values(db().teams).filter((t) => t.status === 'approved');
const teamName = (id) => { const t = db().teams[id]; return t ? t.name : '?'; };
const teamLabel = (t) => (t.league ? `${t.name} (${t.league})` : t.name);
const rosterOf = (teamId) => Object.entries(db().players).filter(([, p]) => p.teamId === teamId).map(([id]) => id);
const locked = () => Date.now() > new Date(db().settings.lockAt).getTime();
const fmt = (iso) => iso ? new Date(iso).toLocaleString('ro-RO', { timeZone: 'Europe/Bucharest', weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'ora nestabilită';
const emb = (title, desc) => new EmbedBuilder().setColor(COLOR).setTitle(title).setDescription(desc || null).setFooter({ text: 'Champions League Winter Cup (CLC)' });
const row = (...btns) => new ActionRowBuilder().addComponents(...btns);
const btn = (id, label, style = ButtonStyle.Primary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const say = (i, content) => (i.deferred || i.replied) ? i.editReply({ content }) : i.reply({ content, flags: EPH });

function modal(id, title, fields) {
  const m = new ModalBuilder().setCustomId(id).setTitle(title);
  m.addComponents(...fields.map((f) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(f.id).setLabel(f.label).setStyle(TextInputStyle.Short)
      .setRequired(f.req !== false).setMaxLength(f.max || 60).setPlaceholder(f.ph || ''))));
  return m;
}

async function setNick(member, tag) {
  try {
    const p = db().players[member.id] || (db().players[member.id] = { teamId: null });
    if (!p.base) p.base = L.nickBase(member.displayName);
    await member.setNickname(L.nickname(p.base, tag));
  } catch { /* fără permisiune (ex. ownerul serverului) */ }
}
async function sendTo(key, payload) {
  const c = chan(key);
  if (c) return c.send(payload).catch(() => null);
  return null;
}
async function ensureMsg(key, channel, payload) {
  const id = db().cfg.msgs[key];
  if (id) {
    const m = await channel.messages.fetch(id).catch(() => null);
    if (m) { await m.edit(payload).catch(() => {}); return m; }
  }
  const m = await channel.send(payload);
  db().cfg.msgs[key] = m.id; save();
  return m;
}
const log = (txt) => sendTo('loguri', { content: txt.slice(0, 1900) });

// ───────────────────────── /setup ─────────────────────────
const ROLE_DEFS = [
  ['staff', 'CLC Staff', 0xf1c40f, true, [P.ManageMessages, P.KickMembers, P.ModerateMembers, P.ManageNicknames, P.ManageChannels, P.ManageRoles, P.MentionEveryone]],
  ['moderator', 'Moderator', 0x2ecc71, true, [P.ManageMessages, P.ModerateMembers, P.ManageNicknames]],
  ['arbitru', 'Arbitru', 0xe67e22, true, []],
  ['media', 'Media', 0x9b59b6, true, []],
  ['campion', 'Campion CLC', 0xffd700, true, []],
  ['owner', 'Owner echipă', 0x3498db, true, []],
  ['antrenor', 'Antrenor', 0x5dade2, false, []],
  ['jucator', 'Jucător CLC', 0x6ec6ff, false, []],
  ['liber', 'Jucător liber', 0x95a5a6, false, []],
];

async function runSetup(guild, i) {
  const out = [];
  // 1. roluri
  await guild.roles.fetch();
  for (const [key, name, color, hoist, perms] of ROLE_DEFS) {
    let r = guild.roles.cache.get(db().cfg.roles[key]) || guild.roles.cache.find((x) => x.name === name);
    if (!r) r = await guild.roles.create({ name, color, hoist, permissions: perms, mentionable: key !== 'jucator', reason: 'CLC setup' });
    db().cfg.roles[key] = r.id;
  }
  save();
  // membrii existenți primesc rolul și prefixul
  try {
    const all = await guild.members.fetch();
    for (const m of all.values()) {
      if (m.user.bot) continue;
      if (!m.roles.cache.has(roleId('jucator'))) await m.roles.add(roleId('jucator')).catch(() => {});
      if (!db().players[m.id]) db().players[m.id] = { teamId: null, base: m.user.globalName || m.user.username };
      await setNick(m, db().teams[db().players[m.id].teamId]?.tag || null);
    }
    save();
  } catch { out.push('⚠️ nu am putut actualiza membrii existenți'); }
  // iconiță rol pentru jucători (necesită boost nivel 2)
  try { await guild.roles.cache.get(roleId('jucator')).setIcon(LOGO); out.push('✅ iconița rolului Jucător CLC'); } catch { out.push('ℹ️ iconița rolului: necesită boost nivel 2, o pun după ce îl ai (/setup din nou)'); }
  try { await guild.setIcon(LOGO); out.push('✅ iconița serverului'); } catch { out.push('⚠️ iconița serverului nu s-a putut seta'); }
  try { await guild.setVerificationLevel(2); } catch {}
  try {
    const rules = await guild.autoModerationRules.fetch();
    if (!rules.find((r) => r.name === 'Anti-spam CLC')) {
      await guild.autoModerationRules.create({ name: 'Anti-spam CLC', eventType: 1, triggerType: 3, actions: [{ type: 1 }], enabled: true });
    }
  } catch { out.push('⚠️ AutoMod nu s-a putut crea'); }

  // 2. canale
  const everyone = guild.id;
  const [staff, mod, arb, player] = ['staff', 'moderator', 'arbitru', 'jucator'].map(roleId);
  const RW = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks, P.AddReactions];
  const RO = [P.ViewChannel, P.ReadMessageHistory];
  const st = [{ id: staff, allow: [...RW, P.ManageMessages] }, { id: mod, allow: [...RW, P.ManageMessages] }];
  const OW = {
    publicRO: [{ id: everyone, allow: RO, deny: [P.SendMessages, P.AddReactions, P.CreatePublicThreads] }, ...st],
    playerRO: [{ id: everyone, deny: [P.ViewChannel] }, { id: player, allow: RO, deny: [P.SendMessages, P.AddReactions] }, ...st],
    playerRW: [{ id: everyone, deny: [P.ViewChannel] }, { id: player, allow: RW }, ...st],
    staffOnly: [{ id: everyone, deny: [P.ViewChannel] }, ...st],
    arbitri: [{ id: everyone, deny: [P.ViewChannel] }, { id: arb, allow: RW }, ...st],
  };
  const layout = [
    ['INFORMAȚII', null, [
      ['bun-venit', 'publicRO', 'Începe aici.'], ['regulament', 'publicRO', 'Regulamentul turneului.'],
      ['anunțuri', 'publicRO', 'Anunțuri oficiale și reminder-e de meci.'], ['întrebări-frecvente', 'publicRO', 'Răspunsuri rapide.']]],
    ['ÎNSCRIERE ȘI TRANSFERURI', null, [
      ['înscrie-echipa', 'playerRO', 'Ownerii înscriu echipa aici.'], ['jucători-liberi', 'playerRO', 'Lista jucătorilor fără echipă.'],
      ['oferte', 'playerRO', 'Ofertele trimise de antrenori.']]],
    ['TURNEU', null, [
      ['tragerea-la-sorți', 'playerRO', 'Urnele și extragerea.'], ['program', 'playerRO', 'Programul meciurilor.'],
      ['rezultate', 'playerRO', 'Rezultatele confirmate de arbitri.'], ['clasament', 'playerRO', 'Clasamentul fazei de ligă.'],
      ['media-clipuri', 'playerRW', 'Clipuri și momente.']]],
    ['COMUNITATE', null, [['chat-general', 'playerRW', 'Discuții.'], ['caut-echipă', 'playerRW', 'Discuții despre transferuri.']]],
    ['SUPORT', null, [['contestații', 'playerRO', 'Deschide un tichet pentru contestații.'], ['ajutor', 'playerRW', 'Întrebări către staff.']]],
    ['STAFF', 'staffOnly', [
      ['staff-chat', 'staffOnly', ''], ['aprobări-echipe', 'staffOnly', 'Cererile de înscriere.'],
      ['loguri', 'staffOnly', 'Intrări, ieșiri, aprobări.']]],
    ['ARBITRI', 'arbitri', [['arbitri-chat', 'arbitri', ''], ['raportare-scor', 'arbitri', 'Folosește /rezultat.']]],
  ];
  for (const [catName, catOw, chans] of layout) {
    const cOw = OW[catOw] || OW.publicRO;
    let cat = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === catName);
    if (!cat) cat = await guild.channels.create({ name: catName, type: ChannelType.GuildCategory, permissionOverwrites: cOw });
    for (const [name, ow, topic] of chans) {
      let ch = guild.channels.cache.get(db().cfg.channels[name.replace(/-/g, '_')]) ||
        guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name === name && c.parentId === cat.id);
      if (!ch) ch = await guild.channels.create({ name, type: ChannelType.GuildText, parent: cat.id, topic: topic || undefined, permissionOverwrites: OW[ow] });
      else { await ch.setParent(cat.id, { lockPermissions: false }).catch(() => {}); await ch.permissionOverwrites.set(OW[ow]).catch(() => {}); }
      db().cfg.channels[name.replace(/-/g, '_')] = ch.id;
    }
  }
  // canale vocale
  let vcat = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === 'MECIURI VOCAL');
  if (!vcat) vcat = await guild.channels.create({ name: 'MECIURI VOCAL', type: ChannelType.GuildCategory, permissionOverwrites: OW.playerRW });
  for (const v of ['Lobby', 'Meci 1', 'Meci 2', 'Arbitri']) {
    if (!guild.channels.cache.find((c) => c.type === ChannelType.GuildVoice && c.name === v && c.parentId === vcat.id)) {
      await guild.channels.create({ name: v, type: ChannelType.GuildVoice, parent: vcat.id, permissionOverwrites: v === 'Arbitri' ? OW.arbitri : OW.playerRW });
    }
  }
  save();

  // 3. mesaje fixe
  await ensureMsg('welcome', chan('bun_venit'), { embeds: [emb('Bun venit la Champions League Winter Cup (CLC)',
    'Turneu de fotbal Roblox 4v4, 16 echipe din ligi diferite, între **26 și 30 decembrie 2026**. Înscriere gratuită, premii de **1.000 lei**.\n\n' +
    '• Ai primit automat rolul **Jucător CLC** și prefixul `[CLC]` în poreclă.\n' +
    '• Ownerii își înscriu echipa în <#' + chId('înscrie_echipa') + '>.\n' +
    '• Jucătorii fără echipă se pun pe lista din <#' + chId('jucători_liberi') + '>.\n' +
    '• Citește <#' + chId('regulament') + '> și <#' + chId('întrebări_frecvente') + '>.')] });
  await ensureMsg('regulament', chan('regulament'), { embeds: [emb('Regulament',
    '**1. Participare:** echipe existente din ligi de fotbal Roblox. Înscrierea se face de owner și este aprobată de staff. 16 locuri.\n' +
    '**2. Echipe:** se joacă 4v4, lot de 5–10 jucători. Un jucător joacă pentru o singură echipă.\n' +
    '**3. Transferuri:** ofertele se trimit din server (`/oferta`), jucătorul acceptă sau refuză. Lotul se blochează pe **24 decembrie**.\n' +
    '**4. Format:** 4 meciuri în faza de ligă cu 4 adversari diferiți, top 8 în sferturi, apoi semifinale și finala. Meci unic.\n' +
    '**5. Puncte:** victorie 3, egal 1, înfrângere 0. Departajare: golaveraj, goluri marcate, victorii, fair-play.\n' +
    '**6. Meci:** 2 reprize de 5 minute, 1 minut pauză. Prezență pe server cu 15 minute înainte. Sub 3 jucători la ora meciului: 0–3 la masa verde.\n' +
    '**7. Arbitri:** fiecare meci are arbitru, el confirmă scorul. Decizia lui este finală în meci; contestațiile se fac prin tichet în <#' + chId('contestații') + '>.\n' +
    '**8. Fair-play:** respect. Exploiturile, cheat-urile și conturile alternative duc la descalificare.')] });
  await ensureMsg('faq', chan('întrebări_frecvente'), { embeds: [emb('Întrebări frecvente',
    '**Cât costă înscrierea?** Nimic, înscrierea este gratuită.\n**Ce premii sunt?** 1.000 lei: 600 campioana, 250 finalista, 150 MVP.\n' +
    '**Când se joacă?** 26–29 decembrie faza de ligă, 30 decembrie eliminatoriile și finala.\n**Pot juca cu logoul ligii mele?** Da, sau cu numele ligii în paranteză.\n' +
    '**Cum primesc ofertă?** Te pui pe lista din <#' + chId('jucători_liberi') + '>; antrenorii îți trimit oferte.')] });
  await ensureMsg('panelReg', chan('înscrie_echipa'), { embeds: [emb('Înscrie-ți echipa', 'Apasă butonul și completează formularul. Staff-ul verifică și confirmă locul.')], components: [row(btn('reg:open', 'Înscrie echipa', ButtonStyle.Success))] });
  await ensureMsg('panelFree', chan('jucători_liberi'), { embeds: [emb('Ești jucător liber?', 'Apasă butonul ca să apari în lista de mai jos. Antrenorii echipelor îți pot trimite oferte.')], components: [row(btn('fa:open', 'Intră pe lista liberi', ButtonStyle.Success), btn('fa:leave', 'Ieși de pe listă', ButtonStyle.Secondary))] });
  await refreshFreeList();
  await ensureMsg('panelTicket', chan('contestații'), { embeds: [emb('Contestații', 'Dacă ai o contestație legată de un meci, deschide un tichet. Răspunde staff-ul sau un arbitru.')], components: [row(btn('tic:open', 'Deschide tichet', ButtonStyle.Danger))] });
  await refreshStandings(); await refreshProgram();
  out.push('✅ roluri, canale, permisiuni și mesaje fixe');
  return out;
}

// ───────────────────────── liste și afișaje ─────────────────────────
async function refreshFreeList() {
  const c = chan('jucători_liberi'); if (!c) return;
  const items = Object.entries(db().free).map(([id, f]) => `• <@${id}> · ${f.roblox}${f.pos ? ' · ' + f.pos : ''}`);
  await ensureMsg('freeList', c, { embeds: [emb(`Jucători liberi (${items.length})`, items.join('\n') || 'Nimeni deocamdată.')] });
}
async function refreshStandings() {
  const c = chan('clasament'); if (!c) return;
  const t = L.standings(db().teams, db().matches);
  const pad = (s, n) => String(s).padEnd(n).slice(0, n);
  let txt = '```\n#  ' + pad('Echipa', 16) + ' J  V  E  I  GM:GP  DG  Pct\n';
  t.forEach((x, k) => { txt += `${pad(k + 1, 2)} ${pad(x.name, 16)} ${pad(x.J, 2)} ${pad(x.V, 2)} ${pad(x.E, 2)} ${pad(x.I, 2)} ${pad(x.GM + ':' + x.GP, 6)} ${pad(x.DG, 3)} ${x.P}\n` + (k === 7 ? '-- top 8 merg în sferturi --\n' : ''); });
  txt += '```';
  await ensureMsg('standings', c, { embeds: [emb('Clasament, faza de ligă', t.length ? txt : 'Încă nu sunt echipe aprobate.')] });
}
const stageName = { liga: 'Etapa', qf: 'Sferturi', sf: 'Semifinale', final: 'Finala' };
async function refreshProgram() {
  const c = chan('program'); if (!c) return;
  const ms = db().matches;
  if (!ms.length) { await ensureMsg('program', c, { embeds: [emb('Program', 'Programul apare după tragerea la sorți.')] }); return; }
  const groups = {};
  ms.forEach((m) => { const k = m.stage === 'liga' ? `Etapa ${m.round}` : stageName[m.stage]; (groups[k] = groups[k] || []).push(m); });
  let txt = '';
  for (const [k, g] of Object.entries(groups)) {
    txt += `**${k}**\n` + g.map((m) => `\`#${m.id}\` ${fmt(m.time)} · ${teamName(m.home)} ${m.done ? `**${m.hs}-${m.as}**` : 'vs'} ${teamName(m.away)}`).join('\n') + '\n\n';
  }
  await ensureMsg('program', c, { embeds: [emb('Program și rezultate', txt.slice(0, 4000))] });
}

// ───────────────────────── comenzi slash ─────────────────────────
const commands = [
  new SlashCommandBuilder().setName('setup').setDescription('Creează canalele, rolurile și mesajele serverului (admin)').setDefaultMemberPermissions(P.Administrator),
  new SlashCommandBuilder().setName('oferta').setDescription('Trimite o ofertă unui jucător (owner/antrenor)').addUserOption((o) => o.setName('jucator').setDescription('Jucătorul').setRequired(true)),
  new SlashCommandBuilder().setName('elibereaza').setDescription('Elimină un jucător din echipă (owner/antrenor)').addUserOption((o) => o.setName('jucator').setDescription('Jucătorul').setRequired(true)),
  new SlashCommandBuilder().setName('plec').setDescription('Părăsești echipa (doar înainte de blocarea loturilor)'),
  new SlashCommandBuilder().setName('antrenor').setDescription('Dă drept de antrenor unui coleg de echipă (owner)').addUserOption((o) => o.setName('jucator').setDescription('Jucătorul').setRequired(true)),
  new SlashCommandBuilder().setName('echipe').setDescription('Arată echipele înscrise'),
  new SlashCommandBuilder().setName('clasament').setDescription('Arată clasamentul'),
  new SlashCommandBuilder().setName('urna').setDescription('Setează urna unei echipe (staff)')
    .addStringOption((o) => o.setName('echipa').setDescription('Echipa').setRequired(true).setAutocomplete(true))
    .addIntegerOption((o) => o.setName('urna').setDescription('1-4').setRequired(true).setMinValue(1).setMaxValue(4)),
  new SlashCommandBuilder().setName('sterge-echipa').setDescription('Șterge o echipă, rolul și canalul ei (staff)')
    .addStringOption((o) => o.setName('echipa').setDescription('Echipa').setRequired(true).setAutocomplete(true)),
  new SlashCommandBuilder().setName('urne-auto').setDescription('Împarte aleator echipele în 4 urne (staff)'),
  new SlashCommandBuilder().setName('tragere').setDescription('Extrage meciurile fazei de ligă (staff)'),
  new SlashCommandBuilder().setName('program').setDescription('Setează orele fazei de ligă (staff)')
    .addStringOption((o) => o.setName('data').setDescription('Ziua primei etape, AAAA-LL-ZZ').setRequired(true))
    .addStringOption((o) => o.setName('ora').setDescription('Ora primului meci, HH:MM').setRequired(true))
    .addIntegerOption((o) => o.setName('interval').setDescription('Minute între intervale (implicit 30)').setMinValue(10)),
  new SlashCommandBuilder().setName('eliminatorii').setDescription('Creează sferturile din top 8 (staff)')
    .addStringOption((o) => o.setName('data').setDescription('AAAA-LL-ZZ').setRequired(true))
    .addStringOption((o) => o.setName('ora').setDescription('HH:MM').setRequired(true))
    .addIntegerOption((o) => o.setName('interval').setDescription('Minute între meciuri (implicit 40)').setMinValue(10)),
  new SlashCommandBuilder().setName('muta').setDescription('Schimbă ora unui meci (staff)')
    .addIntegerOption((o) => o.setName('meci').setDescription('Numărul meciului').setRequired(true))
    .addStringOption((o) => o.setName('data').setDescription('AAAA-LL-ZZ').setRequired(true))
    .addStringOption((o) => o.setName('ora').setDescription('HH:MM').setRequired(true)),
  new SlashCommandBuilder().setName('rezultat').setDescription('Raportează scorul unui meci (arbitru/staff)')
    .addIntegerOption((o) => o.setName('meci').setDescription('Numărul meciului').setRequired(true))
    .addIntegerOption((o) => o.setName('scor1').setDescription('Goluri echipa 1 (prima din program)').setRequired(true).setMinValue(0))
    .addIntegerOption((o) => o.setName('scor2').setDescription('Goluri echipa 2').setRequired(true).setMinValue(0))
    .addStringOption((o) => o.setName('penalty').setDescription('Doar în eliminatorii, la egalitate: cine câștigă').addChoices({ name: 'Echipa 1', value: 'home' }, { name: 'Echipa 2', value: 'away' })),
].map((c) => c.toJSON());

async function findTeamByUser(userId) {
  const p = db().players[userId];
  return p && p.teamId ? db().teams[p.teamId] : null;
}
const canCoach = (t, userId) => t && (t.ownerId === userId || (t.coaches || []).includes(userId));

async function onCommand(i) {
  const n = i.commandName;
  const guild = i.guild;
  if (n === 'setup') {
    if (!i.memberPermissions.has(P.Administrator)) return say(i, 'Doar administratorii pot rula /setup.');
    await i.deferReply({ flags: EPH });
    const out = await runSetup(guild, i);
    return i.editReply(out.join('\n'));
  }
  if (n === 'clasament') { await i.deferReply({ flags: EPH }); await refreshStandings(); return i.editReply(`Clasamentul este în <#${chId('clasament')}>.`); }
  if (n === 'echipe') {
    const t = teamsApproved();
    const txt = t.map((x) => `• **${teamLabel(x)}** [${x.tag}] · ${rosterOf(x.id).length} jucători · urna ${x.pot || '-'}`).join('\n') || 'Nicio echipă aprobată încă.';
    return i.reply({ embeds: [emb(`Echipe (${t.length}/${db().settings.maxTeams})`, txt)], flags: EPH });
  }
  if (n === 'oferta') {
    await i.deferReply({ flags: EPH });
    const t = await findTeamByUser(i.user.id);
    if (!canCoach(t, i.user.id)) return i.editReply('Doar ownerul sau antrenorul unei echipe aprobate poate trimite oferte.');
    if (locked()) return i.editReply('Transferurile sunt închise (loturile s-au blocat).');
    const target = i.options.getUser('jucator');
    if (target.bot) return i.editReply('Nu poți trimite ofertă unui bot.');
    const tp = db().players[target.id];
    if (tp && tp.teamId) return i.editReply('Jucătorul este deja într-o echipă.');
    if (rosterOf(t.id).length >= db().settings.maxRoster) return i.editReply(`Lotul este plin (${db().settings.maxRoster} jucători).`);
    const id = ++db().seq.offer;
    db().offers[id] = { id, teamId: t.id, userId: target.id, by: i.user.id, status: 'open' }; save();
    const c = chan('oferte');
    const m = await c.send({ content: `<@${target.id}>`, embeds: [emb('Ofertă de transfer', `**${teamLabel(t)}** te invită în echipă.\nTrimisă de <@${i.user.id}>.`)],
      components: [row(btn(`off:ok:${id}`, 'Accept', ButtonStyle.Success), btn(`off:no:${id}`, 'Refuz', ButtonStyle.Danger))] });
    db().offers[id].msgId = m.id; save();
    return i.editReply(`Oferta a fost trimisă în <#${chId('oferte')}>.`);
  }
  if (n === 'plec' || n === 'elibereaza') {
    await i.deferReply({ flags: EPH });
    if (locked()) return i.editReply('Loturile sunt blocate.');
    let userId = i.user.id;
    if (n === 'elibereaza') {
      const t = await findTeamByUser(i.user.id);
      if (!canCoach(t, i.user.id)) return i.editReply('Doar ownerul sau antrenorul poate elibera jucători.');
      userId = i.options.getUser('jucator').id;
      if (db().players[userId]?.teamId !== t.id) return i.editReply('Jucătorul nu este în echipa ta.');
    }
    const p = db().players[userId];
    if (!p || !p.teamId) return i.editReply('Nu ești într-o echipă.');
    const t = db().teams[p.teamId];
    if (t.ownerId === userId) return i.editReply('Ownerul nu poate părăsi echipa.');
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member) { await member.roles.remove([t.roleId, roleId('antrenor')]).catch(() => {}); await setNick(member, null); }
    t.coaches = (t.coaches || []).filter((x) => x !== userId);
    p.teamId = null; save();
    log(`↩️ <@${userId}> a părăsit echipa ${t.name}.`);
    return i.editReply('Gata, jucătorul nu mai este în echipă.');
  }
  if (n === 'antrenor') {
    await i.deferReply({ flags: EPH });
    const t = await findTeamByUser(i.user.id);
    if (!t || t.ownerId !== i.user.id) return i.editReply('Doar ownerul unei echipe poate numi antrenori.');
    const u = i.options.getUser('jucator');
    if (db().players[u.id]?.teamId !== t.id) return i.editReply('Jucătorul trebuie să fie în echipa ta.');
    t.coaches = [...new Set([...(t.coaches || []), u.id])]; save();
    const m = await guild.members.fetch(u.id).catch(() => null);
    if (m) await m.roles.add(roleId('antrenor')).catch(() => {});
    return i.editReply(`<@${u.id}> poate trimite oferte pentru ${t.name}.`);
  }
  // comenzi doar pentru staff / arbitri
  if (['urna', 'urne-auto', 'tragere', 'program', 'eliminatorii', 'muta', 'sterge-echipa'].includes(n) && !isStaff(i.member)) return say(i, 'Comandă doar pentru staff.');
  if (n === 'rezultat' && !isRef(i.member)) return say(i, 'Comandă doar pentru arbitri și staff.');

  if (n === 'sterge-echipa') {
    await i.deferReply({ flags: EPH });
    const t = db().teams[i.options.getString('echipa')];
    if (!t) return i.editReply('Echipă negăsită.');
    if (db().matches.some((m) => m.home === t.id || m.away === t.id)) return i.editReply('Echipa are meciuri în program; nu poate fi ștearsă după tragerea la sorți.');
    for (const [uid, p] of Object.entries(db().players)) {
      if (p.teamId !== t.id) continue;
      const m = await guild.members.fetch(uid).catch(() => null);
      if (m) { await m.roles.remove([roleId('owner'), roleId('antrenor')].filter(Boolean)).catch(() => {}); await setNick(m, null); }
      p.teamId = null;
    }
    for (const o of Object.values(db().offers)) if (o.teamId === t.id && o.status === 'open') o.status = 'closed';
    if (t.roleId) await guild.roles.delete(t.roleId).catch(() => {});
    if (t.channelId) await guild.channels.delete(t.channelId).catch(() => {});
    const name = teamLabel(t);
    delete db().teams[t.id]; save();
    await refreshStandings().catch(() => {});
    log(`🗑️ Echipa ${name} a fost ștearsă de <@${i.user.id}>.`);
    return i.editReply(`Echipa **${name}** a fost ștearsă (rol, canal și date).`);
  }
  if (n === 'urna') {
    const t = db().teams[i.options.getString('echipa')];
    if (!t) return say(i, 'Echipă negăsită.');
    t.pot = i.options.getInteger('urna'); save();
    return say(i, `${t.name} este în urna ${t.pot}.`);
  }
  if (n === 'urne-auto') {
    const t = L.shuffle(teamsApproved());
    if (t.length !== db().settings.maxTeams) return say(i, `Sunt necesare ${db().settings.maxTeams} echipe aprobate (acum ${t.length}).`);
    t.forEach((x, k) => { x.pot = Math.floor(k / 4) + 1; }); save();
    return say(i, 'Urnele au fost completate aleator. Verifică cu /echipe, apoi rulează /tragere.');
  }
  if (n === 'tragere') {
    await i.deferReply({ flags: EPH });
    if (db().matches.some((m) => m.stage === 'liga')) return i.editReply('Tragerea a fost deja făcută.');
    const pots = [1, 2, 3, 4].map((p) => teamsApproved().filter((t) => t.pot === p));
    let rounds;
    try { rounds = L.drawLeague(pots); } catch (e) { return i.editReply('Urnele nu sunt complete: ' + e.message + ' Folosește /urna sau /urne-auto.'); }
    rounds.forEach((r, ri) => r.forEach(([a, b]) => { db().matches.push({ id: ++db().seq.match, stage: 'liga', round: ri + 1, home: a.id, away: b.id, done: false }); }));
    save();
    const c = chan('tragerea_la_sorți');
    await c.send({ embeds: [emb('Urnele', pots.map((p, k) => `**Urna ${k + 1}:** ${p.map((t) => teamLabel(t)).join(', ')}`).join('\n'))] });
    for (let r = 1; r <= 4; r++) {
      await c.send({ embeds: [emb(`Etapa ${r}`, db().matches.filter((m) => m.round === r && m.stage === 'liga').map((m) => `\`#${m.id}\` ${teamName(m.home)} vs ${teamName(m.away)}`).join('\n'))] });
    }
    await refreshProgram();
    return i.editReply('Tragerea a fost făcută. Setează orele cu /program.');
  }
  if (n === 'program') {
    await i.deferReply({ flags: EPH });
    if (!db().matches.some((m) => m.stage === 'liga')) return i.editReply('Fă mai întâi /tragere.');
    let start;
    try { start = L.parseDateTime(i.options.getString('data'), i.options.getString('ora'), db().settings.tz); } catch (e) { return i.editReply(e.message); }
    L.scheduleLeague(db().matches, start, i.options.getInteger('interval') || 30);
    db().matches.forEach((m) => { if (m.stage === 'liga') m.reminded = false; });
    save(); await refreshProgram();
    return i.editReply(`Program setat, vezi <#${chId('program')}>.`);
  }
  if (n === 'muta') {
    await i.deferReply({ flags: EPH });
    const m = db().matches.find((x) => x.id === i.options.getInteger('meci'));
    if (!m) return i.editReply('Meci negăsit.');
    try { m.time = L.parseDateTime(i.options.getString('data'), i.options.getString('ora'), db().settings.tz).toISOString(); } catch (e) { return i.editReply(e.message); }
    m.reminded = false; save(); await refreshProgram();
    return i.editReply(`Meciul #${m.id} este acum ${fmt(m.time)}.`);
  }
  if (n === 'eliminatorii') {
    await i.deferReply({ flags: EPH });
    const liga = db().matches.filter((m) => m.stage === 'liga');
    if (!liga.length || liga.some((m) => !m.done)) return i.editReply('Faza de ligă nu s-a terminat.');
    if (db().matches.some((m) => m.stage === 'qf')) return i.editReply('Sferturile există deja.');
    let start;
    try { start = L.parseDateTime(i.options.getString('data'), i.options.getString('ora'), db().settings.tz); } catch (e) { return i.editReply(e.message); }
    const step = (i.options.getInteger('interval') || 40) * 60000;
    L.quarterPairs(L.standings(db().teams, db().matches)).forEach(([a, b], k) => {
      db().matches.push({ id: ++db().seq.match, stage: 'qf', round: 1, slot: k + 1, home: a, away: b, done: false, time: new Date(start.getTime() + k * step).toISOString() });
    });
    db().koStep = step; save(); await refreshProgram();
    await sendTo('anunțuri', { embeds: [emb('Sferturile de finală sunt stabilite', db().matches.filter((m) => m.stage === 'qf').map((m) => `\`#${m.id}\` ${fmt(m.time)} · ${teamName(m.home)} vs ${teamName(m.away)}`).join('\n'))] });
    return i.editReply('Sferturile au fost create.');
  }
  if (n === 'rezultat') {
    await i.deferReply({ flags: EPH });
    const m = db().matches.find((x) => x.id === i.options.getInteger('meci'));
    if (!m) return i.editReply('Meci negăsit.');
    const hs = i.options.getInteger('scor1'), as = i.options.getInteger('scor2'), pen = i.options.getString('penalty');
    if (m.stage !== 'liga' && hs === as && !pen) return i.editReply('În eliminatorii nu există egal: completează și "penalty" (cine câștigă).');
    m.hs = hs; m.as = as; m.pen = hs === as && pen ? (pen === 'home' ? m.home : m.away) : null; m.done = true; save();
    await sendTo('rezultate', { embeds: [emb(`Rezultat · ${m.stage === 'liga' ? 'Etapa ' + m.round : stageName[m.stage]}`, `\`#${m.id}\` **${teamName(m.home)} ${hs}-${as} ${teamName(m.away)}**${m.pen ? `\nCâștigă la departajare: **${teamName(m.pen)}**` : ''}\nRaportat de <@${i.user.id}>`)] });
    await afterResult(m);
    return i.editReply('Rezultat salvat.');
  }
}

async function afterResult(m) {
  await refreshStandings(); await refreshProgram();
  const ms = db().matches;
  if (m.stage === 'liga' && ms.filter((x) => x.stage === 'liga').every((x) => x.done)) {
    const top = L.standings(db().teams, ms).slice(0, 8).map((x, k) => `${k + 1}. ${x.name}`).join('\n');
    await sendTo('anunțuri', { embeds: [emb('Faza de ligă s-a încheiat', 'Primele 8 echipe merg în sferturi:\n' + top)] });
    await sendTo('staff_chat', { content: 'Faza de ligă s-a încheiat. Rulează `/eliminatorii data ora` ca să creezi sferturile.' });
  }
  const step = db().koStep || 2400000;
  const next = (from, to, pairs) => {
    const prev = ms.filter((x) => x.stage === from).sort((a, b) => a.slot - b.slot);
    if (prev.length && prev.every((x) => x.done) && !ms.some((x) => x.stage === to)) {
      const base = new Date(prev[prev.length - 1].time).getTime() + step;
      pairs(prev).forEach(([a, b], k) => ms.push({ id: ++db().seq.match, stage: to, round: 1, slot: k + 1, home: a, away: b, done: false, time: new Date(base + k * step).toISOString() }));
      save();
      return true;
    }
    return false;
  };
  const w = L.winnerOf;
  if (next('qf', 'sf', (q) => [[w(q[0]), w(q[3])], [w(q[1]), w(q[2])]])) {
    await refreshProgram();
    await sendTo('anunțuri', { embeds: [emb('Semifinalele sunt stabilite', ms.filter((x) => x.stage === 'sf').map((x) => `\`#${x.id}\` ${fmt(x.time)} · ${teamName(x.home)} vs ${teamName(x.away)}`).join('\n'))] });
  }
  if (next('sf', 'final', (s) => [[w(s[0]), w(s[1])]])) {
    await refreshProgram();
    const f = ms.find((x) => x.stage === 'final');
    await sendTo('anunțuri', { embeds: [emb('Marea finală', `\`#${f.id}\` ${fmt(f.time)} · **${teamName(f.home)} vs ${teamName(f.away)}**`)] });
  }
  if (m.stage === 'final') {
    const champ = db().teams[L.winnerOf(m)];
    await sendTo('anunțuri', { content: `<@&${champ.roleId}>`, embeds: [emb('🏆 Campioana CLC', `**${teamLabel(champ)}** câștigă Champions League Winter Cup!`)] });
    for (const uid of rosterOf(champ.id)) {
      const mem = await G().members.fetch(uid).catch(() => null);
      if (mem) await mem.roles.add(roleId('campion')).catch(() => {});
    }
  }
}

// ───────────────────────── autocomplete ─────────────────────────
async function onAuto(i) {
  const q = (i.options.getFocused() || '').toLowerCase();
  const pool = i.commandName === 'sterge-echipa' ? Object.values(db().teams).filter((t) => t.status !== 'rejected') : teamsApproved();
  await i.respond(pool.filter((t) => t.name.toLowerCase().includes(q)).slice(0, 25).map((t) => ({ name: teamLabel(t).slice(0, 100), value: t.id })));
}

// ───────────────────────── butoane ─────────────────────────
async function onButton(i) {
  const [kind, act, arg] = i.customId.split(':');
  if (kind === 'reg' && act === 'open') {
    if (Object.values(db().teams).some((t) => t.ownerId === i.user.id && t.status !== 'rejected')) return say(i, 'Ai deja o echipă înscrisă sau în așteptare.');
    return i.showModal(modal('reg:modal', 'Înscriere echipă', [
      { id: 'name', label: 'Numele echipei', max: 40 }, { id: 'tag', label: 'Prescurtare (2-4 litere)', max: 4, ph: 'ex. CFR' },
      { id: 'league', label: 'Liga din care provii', max: 40, ph: 'ex. Liga rom orange' },
      { id: 'roblox', label: 'Link grup Roblox / nume owner Roblox', max: 100 },
      { id: 'logo', label: 'Link logo (imagine), opțional', max: 200, req: false }]));
  }
  if (kind === 'fa' && act === 'open') {
    if (db().players[i.user.id]?.teamId) return say(i, 'Ești deja într-o echipă.');
    return i.showModal(modal('fa:modal', 'Jucător liber', [
      { id: 'roblox', label: 'Numele tău de Roblox', max: 40 }, { id: 'pos', label: 'Poziția preferată', max: 30, req: false, ph: 'ex. atacant' }]));
  }
  if (kind === 'fa' && act === 'leave') {
    delete db().free[i.user.id]; save(); await i.deferReply({ flags: EPH });
    await i.member.roles.remove(roleId('liber')).catch(() => {}); await refreshFreeList();
    return i.editReply('Ai ieșit de pe lista de jucători liberi.');
  }
  if (kind === 'off') {
    const o = db().offers[arg];
    if (!o || o.status !== 'open') return say(i, 'Oferta nu mai este valabilă.');
    if (i.user.id !== o.userId) return say(i, 'Oferta nu este pentru tine.');
    await i.deferReply({ flags: EPH });
    const t = db().teams[o.teamId];
    if (act === 'no') {
      o.status = 'refused'; save();
      await i.message.edit({ components: [], embeds: [emb('Ofertă refuzată', `<@${o.userId}> a refuzat oferta ${teamLabel(t)}.`)] }).catch(() => {});
      return i.editReply('Ai refuzat oferta.');
    }
    if (locked()) return i.editReply('Transferurile sunt închise.');
    if (db().players[o.userId]?.teamId) return i.editReply('Ești deja într-o echipă.');
    if (rosterOf(t.id).length >= db().settings.maxRoster) return i.editReply('Lotul echipei este plin.');
    o.status = 'accepted';
    const p = db().players[o.userId] || (db().players[o.userId] = {});
    p.teamId = t.id; delete db().free[o.userId]; save();
    await i.member.roles.add(t.roleId).catch(() => {}); await i.member.roles.remove(roleId('liber')).catch(() => {});
    await setNick(i.member, t.tag);
    await i.message.edit({ components: [], embeds: [emb('Transfer confirmat', `<@${o.userId}> a semnat cu **${teamLabel(t)}**.`)] }).catch(() => {});
    await refreshFreeList(); log(`✅ <@${o.userId}> a semnat cu ${t.name}.`);
    return i.editReply(`Bine ai venit la ${t.name}!`);
  }
  if (kind === 'reg' && (act === 'ok' || act === 'no')) {
    if (!isStaff(i.member)) return say(i, 'Doar staff-ul aprobă înscrierile.');
    const t = db().teams[arg];
    if (!t || t.status !== 'pending') return say(i, 'Cererea nu mai este în așteptare.');
    await i.deferReply({ flags: EPH });
    if (act === 'no') {
      t.status = 'rejected'; save();
      await i.message.edit({ components: [], embeds: [emb('Înscriere respinsă', `${teamLabel(t)} · decis de <@${i.user.id}>`)] }).catch(() => {});
      return i.editReply('Respinsă.');
    }
    if (teamsApproved().length >= db().settings.maxTeams) return i.editReply(`Sunt deja ${db().settings.maxTeams} echipe aprobate.`);
    const guild = i.guild;
    const role = await guild.roles.create({ name: teamLabel(t).slice(0, 100), color: COLOR, mentionable: true, reason: 'Echipă CLC' });
    if (t.logo) await role.setIcon(t.logo).catch(() => {}); // necesită boost nivel 2
    const owner = await guild.members.fetch(t.ownerId).catch(() => null);
    const ow = [{ id: guild.id, deny: [P.ViewChannel] }, { id: role.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles] },
      { id: roleId('staff'), allow: [P.ViewChannel, P.SendMessages] }, { id: roleId('moderator'), allow: [P.ViewChannel, P.SendMessages] }];
    let cat = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === 'ECHIPE');
    if (!cat) cat = await guild.channels.create({ name: 'ECHIPE', type: ChannelType.GuildCategory, permissionOverwrites: [{ id: guild.id, deny: [P.ViewChannel] }] });
    const tc = await guild.channels.create({ name: `echipa-${t.tag.toLowerCase()}`, type: ChannelType.GuildText, parent: cat.id, permissionOverwrites: ow });
    t.status = 'approved'; t.roleId = role.id; t.channelId = tc.id; t.coaches = [];
    db().players[t.ownerId] = Object.assign(db().players[t.ownerId] || {}, { teamId: t.id });
    delete db().free[t.ownerId]; save();
    if (owner) { await owner.roles.add([role.id, roleId('owner')]).catch(() => {}); await owner.roles.remove(roleId('liber')).catch(() => {}); await setNick(owner, t.tag); }
    await i.message.edit({ components: [], embeds: [emb('Înscriere aprobată', `${teamLabel(t)} · aprobat de <@${i.user.id}>`)] }).catch(() => {});
    await tc.send(`Bine ați venit, <@${t.ownerId}>! Aici vorbește echipa. Trimite oferte cu \`/oferta\`. Lotul trebuie să aibă ${db().settings.minRoster}-${db().settings.maxRoster} jucători până pe 24 decembrie.`);
    await sendTo('anunțuri', { content: `🏆 **${teamLabel(t)}** s-a înscris în turneu! (${teamsApproved().length}/${db().settings.maxTeams})` });
    await refreshStandings();
    return i.editReply('Echipa a fost aprobată, rolul și canalul au fost create.');
  }
  if (kind === 'tic' && act === 'open') {
    await i.deferReply({ flags: EPH });
    const name = `contestatie-${i.user.username}`.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 90);
    const ex = i.guild.channels.cache.find((c) => c.name === name);
    if (ex) return i.editReply(`Ai deja un tichet deschis: <#${ex.id}>`);
    const parent = chan('contestații')?.parentId;
    const c = await i.guild.channels.create({ name, type: ChannelType.GuildText, parent, permissionOverwrites: [
      { id: i.guild.id, deny: [P.ViewChannel] }, { id: i.user.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles] },
      { id: roleId('staff'), allow: [P.ViewChannel, P.SendMessages] }, { id: roleId('moderator'), allow: [P.ViewChannel, P.SendMessages] }, { id: roleId('arbitru'), allow: [P.ViewChannel, P.SendMessages] }] });
    await c.send({ content: `<@${i.user.id}> <@&${roleId('staff')}>`, embeds: [emb('Tichet de contestație', 'Scrie meciul (#număr), ce s-a întâmplat și trimite dovezi (capturi sau clip). Un membru al staff-ului răspunde.')], components: [row(btn('tic:close', 'Închide tichetul', ButtonStyle.Secondary))] });
    return i.editReply(`Tichet deschis: <#${c.id}>`);
  }
  if (kind === 'tic' && act === 'close') {
    if (!isRef(i.member) && !i.channel.permissionsFor(i.user).has(P.SendMessages)) return say(i, 'Nu poți închide acest tichet.');
    await i.reply({ content: 'Tichetul se închide în 5 secunde.' });
    setTimeout(() => i.channel.delete().catch(() => {}), 5000);
  }
}

// ───────────────────────── formulare ─────────────────────────
async function onModal(i) {
  if (i.customId === 'reg:modal') {
    await i.deferReply({ flags: EPH });
    const f = (k) => i.fields.getTextInputValue(k).trim();
    const name = f('name'), tag = f('tag').toUpperCase(), league = f('league'), roblox = f('roblox');
    let logo = ''; try { logo = f('logo'); } catch {}
    if (!/^[A-Z0-9]{2,4}$/.test(tag)) return i.editReply('Prescurtarea trebuie să aibă 2-4 litere sau cifre, fără spații.');
    if (Object.values(db().teams).some((t) => t.status !== 'rejected' && (t.name.toLowerCase() === name.toLowerCase() || t.tag === tag))) return i.editReply('Există deja o echipă cu acest nume sau această prescurtare.');
    if (logo && !/^https?:\/\//.test(logo)) logo = '';
    const id = ++db().seq.team;
    db().teams[id] = { id, name, tag, league, roblox, logo, ownerId: i.user.id, status: 'pending', coaches: [] }; save();
    await sendTo('aprobări_echipe', { embeds: [emb('Cerere nouă de înscriere', `**${name}** [${tag}]\nLiga: ${league}\nRoblox: ${roblox}\nOwner: <@${i.user.id}>${logo ? `\nLogo: ${logo}` : ''}`)],
      components: [row(btn(`reg:ok:${id}`, 'Aprobă', ButtonStyle.Success), btn(`reg:no:${id}`, 'Respinge', ButtonStyle.Danger))] });
    return i.editReply('Cererea a fost trimisă staff-ului. Primești rolul echipei după aprobare.');
  }
  if (i.customId === 'fa:modal') {
    await i.deferReply({ flags: EPH });
    db().free[i.user.id] = { roblox: i.fields.getTextInputValue('roblox').trim(), pos: i.fields.getTextInputValue('pos').trim() };
    save();
    await i.member.roles.add(roleId('liber')).catch(() => {});
    await refreshFreeList();
    return i.editReply(`Ești pe lista de jucători liberi, vezi <#${chId('jucători_liberi')}>.`);
  }
}

// ───────────────────────── intrări și răspunsuri automate ─────────────────────────
client.on('guildMemberAdd', async (member) => {
  if (member.user.bot) return;
  db().players[member.id] = db().players[member.id] || { teamId: null, base: member.user.globalName || member.user.username };
  save();
  if (roleId('jucator')) await member.roles.add(roleId('jucator')).catch(() => {});
  await setNick(member, db().teams[db().players[member.id].teamId]?.tag || null);
  log(`➕ ${member.user.tag} a intrat în server.`);
});
client.on('guildMemberRemove', (m) => log(`➖ ${m.user.tag} a ieșit din server.`));

const AUTO = [
  [/cum (m[ăa] )?([îi]nscriu|particip)|[îi]nscrier/i, () => `Ownerii înscriu echipa în <#${chId('înscrie_echipa')}> (formular, aprobare de staff). Înscrierea este gratuită, până pe 23 decembrie.`],
  [/premi/i, () => 'Premii de 1.000 lei: 600 campioana, 250 finalista, 150 MVP-ul turneului.'],
  [/c[âa]nd (se )?joac[ăa]|program|ora meci/i, () => `Programul este în <#${chId('program')}>. Faza de ligă: 26–29 decembrie, eliminatoriile și finala: 30 decembrie.`],
  [/regulament|reguli/i, () => `Regulamentul este în <#${chId('regulament')}>.`],
  [/jucator liber|jucător liber|caut echip|nu am echip|cum semnez|oferta|ofert[ăa]/i, () => `Dacă nu ai echipă, intră pe lista din <#${chId('jucători_liberi')}>; antrenorii îți trimit oferte în <#${chId('oferte')}>.`],
  [/clasament|puncte/i, () => `Clasamentul este în <#${chId('clasament')}>.`],
  [/format|c[âa]te meciuri|cum se joac/i, () => 'Faza de ligă: fiecare echipă joacă 4 meciuri cu 4 adversari diferiți. Top 8 merg în sferturi, apoi semifinale și finală. Se joacă 4v4.'],
  [/arbitru|contesta/i, () => `Contestațiile se fac prin tichet în <#${chId('contestații')}>.`],
  [/logo|sigl[ăa]/i, () => 'Echipele joacă cu logoul ligii lor sau cu numele ligii în paranteză. Logoul se trimite la înscriere.'],
];
const cooldown = new Map();
client.on('messageCreate', async (msg) => {
  if (msg.author.bot || !msg.guild || msg.content.length < 4) return;
  const c = msg.channel;
  if (![chId('chat_general'), chId('caut_echipă'), chId('ajutor')].includes(c.id)) return;
  const now = Date.now();
  if ((cooldown.get(c.id) || 0) > now - 20000) return;
  for (const [re, fn] of AUTO) {
    if (re.test(msg.content)) {
      cooldown.set(c.id, now);
      return msg.reply({ content: fn(), allowedMentions: { repliedUser: false } }).catch(() => {});
    }
  }
});

// ───────────────────────── reminder-e meci ─────────────────────────
setInterval(async () => {
  try {
    const now = Date.now();
    for (const m of db().matches) {
      if (m.done || m.reminded || !m.time) continue;
      const diff = new Date(m.time).getTime() - now;
      if (diff <= 30 * 60000 && diff > -10 * 60000) {
        m.reminded = true; save();
        const a = db().teams[m.home], b = db().teams[m.away];
        await sendTo('anunțuri', { content: `<@&${a.roleId}> <@&${b.roleId}> <@&${roleId('arbitru')}>`,
          embeds: [emb('⏰ Meci în 30 de minute', `\`#${m.id}\` **${a.name} vs ${b.name}**\nIntrați pe server cu 15 minute înainte. Începe la ${fmt(m.time)}.`)] });
      }
    }
  } catch (e) { console.error('reminder', e); }
}, 60000);

// ───────────────────────── pornire ─────────────────────────
let started = false;
async function onReady() {
  if (started) return; started = true;
  console.log(`Conectat ca ${client.user.tag}`);
  const g = G();
  if (!g) return console.error('Botul nu este pe niciun server. Adaugă-l cu linkul de invitație.');
  await g.commands.set(commands);
  await g.roles.fetch(); await g.channels.fetch();
  console.log(`Comenzi înregistrate pe ${g.name}.`);
}
client.once('clientReady', onReady);
client.once('ready', onReady);
client.on('interactionCreate', async (i) => {
  try {
    if (i.isChatInputCommand()) return await onCommand(i);
    if (i.isAutocomplete()) return await onAuto(i);
    if (i.isButton()) return await onButton(i);
    if (i.isModalSubmit()) return await onModal(i);
  } catch (e) {
    console.error(e);
    try { await say(i, '❌ A apărut o eroare: ' + e.message); } catch {}
  }
});
client.on('error', console.error);
process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
client.login(TOKEN);
const path = require('path');
const {
  Client, GatewayIntentBits, Partials, ChannelType, PermissionFlagsBits: P,
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const store = require('./db');
const L = require('./logic');

const TOKEN = process.env.DISCORD_TOKEN;
if (!TOKEN) { console.error('Lipsește variabila DISCORD_TOKEN.'); process.exit(1); }
store.load();
const db = () => store.db;
const save = () => store.save();

const COLOR = 0x6ec6ff;
const EPH = 64; // mesaj vizibil doar pentru cel care a apăsat
const LOGO = path.join(__dirname, '..', 'assets', 'clc-logo.png');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  partials: [Partials.GuildMember],
});

// ───────────────────────── utilitare ─────────────────────────
const G = () => (process.env.GUILD_ID ? client.guilds.cache.get(process.env.GUILD_ID) : client.guilds.cache.first());
const roleId = (k) => db().cfg.roles[k];
const chId = (k) => db().cfg.channels[k];
const chan = (k) => G()?.channels.cache.get(chId(k));
const isStaff = (m) => m.permissions.has(P.ManageGuild) || m.roles.cache.has(roleId('staff')) || m.roles.cache.has(roleId('moderator'));
const isRef = (m) => isStaff(m) || m.roles.cache.has(roleId('arbitru'));
const teamsApproved = () => Object.values(db().teams).filter((t) => t.status === 'approved');
const teamName = (id) => { const t = db().teams[id]; return t ? t.name : '?'; };
const teamLabel = (t) => (t.league ? `${t.name} (${t.league})` : t.name);
const rosterOf = (teamId) => Object.entries(db().players).filter(([, p]) => p.teamId === teamId).map(([id]) => id);
const locked = () => Date.now() > new Date(db().settings.lockAt).getTime();
const fmt = (iso) => iso ? new Date(iso).toLocaleString('ro-RO', { timeZone: 'Europe/Bucharest', weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'ora nestabilită';
const emb = (title, desc) => new EmbedBuilder().setColor(COLOR).setTitle(title).setDescription(desc || null).setFooter({ text: 'Champions League Winter Cup (CLC)' });
const row = (...btns) => new ActionRowBuilder().addComponents(...btns);
const btn = (id, label, style = ButtonStyle.Primary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const say = (i, content) => (i.deferred || i.replied) ? i.editReply({ content }) : i.reply({ content, flags: EPH });

function modal(id, title, fields) {
  const m = new ModalBuilder().setCustomId(id).setTitle(title);
  m.addComponents(...fields.map((f) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(f.id).setLabel(f.label).setStyle(TextInputStyle.Short)
      .setRequired(f.req !== false).setMaxLength(f.max || 60).setPlaceholder(f.ph || ''))));
  return m;
}

async function setNick(member, tag) {
  try {
    const p = db().players[member.id] || (db().players[member.id] = { teamId: null });
    if (!p.base) p.base = L.nickBase(member.displayName);
    await member.setNickname(L.nickname(p.base, tag));
  } catch { /* fără permisiune (ex. ownerul serverului) */ }
}
async function sendTo(key, payload) {
  const c = chan(key);
  if (c) return c.send(payload).catch(() => null);
  return null;
}
async function ensureMsg(key, channel, payload) {
  const id = db().cfg.msgs[key];
  if (id) {
    const m = await channel.messages.fetch(id).catch(() => null);
    if (m) { await m.edit(payload).catch(() => {}); return m; }
  }
  const m = await channel.send(payload);
  db().cfg.msgs[key] = m.id; save();
  return m;
}
const log = (txt) => sendTo('loguri', { content: txt.slice(0, 1900) });

// ───────────────────────── /setup ─────────────────────────
const ROLE_DEFS = [
  ['staff', 'CLC Staff', 0xf1c40f, true, [P.ManageMessages, P.KickMembers, P.ModerateMembers, P.ManageNicknames, P.ManageChannels, P.ManageRoles, P.MentionEveryone]],
  ['moderator', 'Moderator', 0x2ecc71, true, [P.ManageMessages, P.ModerateMembers, P.ManageNicknames]],
  ['arbitru', 'Arbitru', 0xe67e22, true, []],
  ['media', 'Media', 0x9b59b6, true, []],
  ['campion', 'Campion CLC', 0xffd700, true, []],
  ['owner', 'Owner echipă', 0x3498db, true, []],
  ['antrenor', 'Antrenor', 0x5dade2, false, []],
  ['jucator', 'Jucător CLC', 0x6ec6ff, false, []],
  ['liber', 'Jucător liber', 0x95a5a6, false, []],
];

async function runSetup(guild, i) {
  const out = [];
  // 1. roluri
  await guild.roles.fetch();
  for (const [key, name, color, hoist, perms] of ROLE_DEFS) {
    let r = guild.roles.cache.get(db().cfg.roles[key]) || guild.roles.cache.find((x) => x.name === name);
    if (!r) r = await guild.roles.create({ name, color, hoist, permissions: perms, mentionable: key !== 'jucator', reason: 'CLC setup' });
    db().cfg.roles[key] = r.id;
  }
  save();
  // membrii existenți primesc rolul și prefixul
  try {
    const all = await guild.members.fetch();
    for (const m of all.values()) {
      if (m.user.bot) continue;
      if (!m.roles.cache.has(roleId('jucator'))) await m.roles.add(roleId('jucator')).catch(() => {});
      if (!db().players[m.id]) db().players[m.id] = { teamId: null, base: m.user.globalName || m.user.username };
      await setNick(m, db().teams[db().players[m.id].teamId]?.tag || null);
    }
    save();
  } catch { out.push('⚠️ nu am putut actualiza membrii existenți'); }
  // iconiță rol pentru jucători (necesită boost nivel 2)
  try { await guild.roles.cache.get(roleId('jucator')).setIcon(LOGO); out.push('✅ iconița rolului Jucător CLC'); } catch { out.push('ℹ️ iconița rolului: necesită boost nivel 2, o pun după ce îl ai (/setup din nou)'); }
  try { await guild.setIcon(LOGO); out.push('✅ iconița serverului'); } catch { out.push('⚠️ iconița serverului nu s-a putut seta'); }
  try { await guild.setVerificationLevel(2); } catch {}
  try {
    const rules = await guild.autoModerationRules.fetch();
    if (!rules.find((r) => r.name === 'Anti-spam CLC')) {
      await guild.autoModerationRules.create({ name: 'Anti-spam CLC', eventType: 1, triggerType: 3, actions: [{ type: 1 }], enabled: true });
    }
  } catch { out.push('⚠️ AutoMod nu s-a putut crea'); }

  // 2. canale
  const everyone = guild.id;
  const [staff, mod, arb, player] = ['staff', 'moderator', 'arbitru', 'jucator'].map(roleId);
  const RW = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks, P.AddReactions];
  const RO = [P.ViewChannel, P.ReadMessageHistory];
  const st = [{ id: staff, allow: [...RW, P.ManageMessages] }, { id: mod, allow: [...RW, P.ManageMessages] }];
  const OW = {
    publicRO: [{ id: everyone, allow: RO, deny: [P.SendMessages, P.AddReactions, P.CreatePublicThreads] }, ...st],
    playerRO: [{ id: everyone, deny: [P.ViewChannel] }, { id: player, allow: RO, deny: [P.SendMessages, P.AddReactions] }, ...st],
    playerRW: [{ id: everyone, deny: [P.ViewChannel] }, { id: player, allow: RW }, ...st],
    staffOnly: [{ id: everyone, deny: [P.ViewChannel] }, ...st],
    arbitri: [{ id: everyone, deny: [P.ViewChannel] }, { id: arb, allow: RW }, ...st],
  };
  const layout = [
    ['INFORMAȚII', null, [
      ['bun-venit', 'publicRO', 'Începe aici.'], ['regulament', 'publicRO', 'Regulamentul turneului.'],
      ['anunțuri', 'publicRO', 'Anunțuri oficiale și reminder-e de meci.'], ['întrebări-frecvente', 'publicRO', 'Răspunsuri rapide.']]],
    ['ÎNSCRIERE ȘI TRANSFERURI', null, [
      ['înscrie-echipa', 'playerRO', 'Ownerii înscriu echipa aici.'], ['jucători-liberi', 'playerRO', 'Lista jucătorilor fără echipă.'],
      ['oferte', 'playerRO', 'Ofertele trimise de antrenori.']]],
    ['TURNEU', null, [
      ['tragerea-la-sorți', 'playerRO', 'Urnele și extragerea.'], ['program', 'playerRO', 'Programul meciurilor.'],
      ['rezultate', 'playerRO', 'Rezultatele confirmate de arbitri.'], ['clasament', 'playerRO', 'Clasamentul fazei de ligă.'],
      ['media-clipuri', 'playerRW', 'Clipuri și momente.']]],
    ['COMUNITATE', null, [['chat-general', 'playerRW', 'Discuții.'], ['caut-echipă', 'playerRW', 'Discuții despre transferuri.']]],
    ['SUPORT', null, [['contestații', 'playerRO', 'Deschide un tichet pentru contestații.'], ['ajutor', 'playerRW', 'Întrebări către staff.']]],
    ['STAFF', 'staffOnly', [
      ['staff-chat', 'staffOnly', ''], ['aprobări-echipe', 'staffOnly', 'Cererile de înscriere.'],
      ['loguri', 'staffOnly', 'Intrări, ieșiri, aprobări.']]],
    ['ARBITRI', 'arbitri', [['arbitri-chat', 'arbitri', ''], ['raportare-scor', 'arbitri', 'Folosește /rezultat.']]],
  ];
  for (const [catName, catOw, chans] of layout) {
    const cOw = OW[catOw] || OW.publicRO;
    let cat = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === catName);
    if (!cat) cat = await guild.channels.create({ name: catName, type: ChannelType.GuildCategory, permissionOverwrites: cOw });
    for (const [name, ow, topic] of chans) {
      let ch = guild.channels.cache.get(db().cfg.channels[name.replace(/-/g, '_')]) ||
        guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name === name && c.parentId === cat.id);
      if (!ch) ch = await guild.channels.create({ name, type: ChannelType.GuildText, parent: cat.id, topic: topic || undefined, permissionOverwrites: OW[ow] });
      else { await ch.setParent(cat.id, { lockPermissions: false }).catch(() => {}); await ch.permissionOverwrites.set(OW[ow]).catch(() => {}); }
      db().cfg.channels[name.replace(/-/g, '_')] = ch.id;
    }
  }
  // canale vocale
  let vcat = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === 'MECIURI VOCAL');
  if (!vcat) vcat = await guild.channels.create({ name: 'MECIURI VOCAL', type: ChannelType.GuildCategory, permissionOverwrites: OW.playerRW });
  for (const v of ['Lobby', 'Meci 1', 'Meci 2', 'Arbitri']) {
    if (!guild.channels.cache.find((c) => c.type === ChannelType.GuildVoice && c.name === v && c.parentId === vcat.id)) {
      await guild.channels.create({ name: v, type: ChannelType.GuildVoice, parent: vcat.id, permissionOverwrites: v === 'Arbitri' ? OW.arbitri : OW.playerRW });
    }
  }
  save();

  // 3. mesaje fixe
  await ensureMsg('welcome', chan('bun_venit'), { embeds: [emb('Bun venit la Champions League Winter Cup (CLC)',
    'Turneu de fotbal Roblox 4v4, 16 echipe din ligi diferite, între **26 și 30 decembrie 2026**. Înscriere gratuită, premii de **1.000 lei**.\n\n' +
    '• Ai primit automat rolul **Jucător CLC** și prefixul `[CLC]` în poreclă.\n' +
    '• Ownerii își înscriu echipa în <#' + chId('înscrie_echipa') + '>.\n' +
    '• Jucătorii fără echipă se pun pe lista din <#' + chId('jucători_liberi') + '>.\n' +
    '• Citește <#' + chId('regulament') + '> și <#' + chId('întrebări_frecvente') + '>.')] });
  await ensureMsg('regulament', chan('regulament'), { embeds: [emb('Regulament',
    '**1. Participare:** echipe existente din ligi de fotbal Roblox. Înscrierea se face de owner și este aprobată de staff. 16 locuri.\n' +
    '**2. Echipe:** se joacă 4v4, lot de 5–10 jucători. Un jucător joacă pentru o singură echipă.\n' +
    '**3. Transferuri:** ofertele se trimit din server (`/oferta`), jucătorul acceptă sau refuză. Lotul se blochează pe **24 decembrie**.\n' +
    '**4. Format:** 4 meciuri în faza de ligă cu 4 adversari diferiți, top 8 în sferturi, apoi semifinale și finala. Meci unic.\n' +
    '**5. Puncte:** victorie 3, egal 1, înfrângere 0. Departajare: golaveraj, goluri marcate, victorii, fair-play.\n' +
    '**6. Meci:** 2 reprize de 5 minute, 1 minut pauză. Prezență pe server cu 15 minute înainte. Sub 3 jucători la ora meciului: 0–3 la masa verde.\n' +
    '**7. Arbitri:** fiecare meci are arbitru, el confirmă scorul. Decizia lui este finală în meci; contestațiile se fac prin tichet în <#' + chId('contestații') + '>.\n' +
    '**8. Fair-play:** respect. Exploiturile, cheat-urile și conturile alternative duc la descalificare.')] });
  await ensureMsg('faq', chan('întrebări_frecvente'), { embeds: [emb('Întrebări frecvente',
    '**Cât costă înscrierea?** Nimic, înscrierea este gratuită.\n**Ce premii sunt?** 1.000 lei: 600 campioana, 250 finalista, 150 MVP.\n' +
    '**Când se joacă?** 26–29 decembrie faza de ligă, 30 decembrie eliminatoriile și finala.\n**Pot juca cu logoul ligii mele?** Da, sau cu numele ligii în paranteză.\n' +
    '**Cum primesc ofertă?** Te pui pe lista din <#' + chId('jucători_liberi') + '>; antrenorii îți trimit oferte.')] });
  await ensureMsg('panelReg', chan('înscrie_echipa'), { embeds: [emb('Înscrie-ți echipa', 'Apasă butonul și completează formularul. Staff-ul verifică și confirmă locul.')], components: [row(btn('reg:open', 'Înscrie echipa', ButtonStyle.Success))] });
  await ensureMsg('panelFree', chan('jucători_liberi'), { embeds: [emb('Ești jucător liber?', 'Apasă butonul ca să apari în lista de mai jos. Antrenorii echipelor îți pot trimite oferte.')], components: [row(btn('fa:open', 'Intră pe lista liberi', ButtonStyle.Success), btn('fa:leave', 'Ieși de pe listă', ButtonStyle.Secondary))] });
  await refreshFreeList();
  await ensureMsg('panelTicket', chan('contestații'), { embeds: [emb('Contestații', 'Dacă ai o contestație legată de un meci, deschide un tichet. Răspunde staff-ul sau un arbitru.')], components: [row(btn('tic:open', 'Deschide tichet', ButtonStyle.Danger))] });
  await refreshStandings(); await refreshProgram();
  out.push('✅ roluri, canale, permisiuni și mesaje fixe');
  return out;
}

// ───────────────────────── liste și afișaje ─────────────────────────
async function refreshFreeList() {
  const c = chan('jucători_liberi'); if (!c) return;
  const items = Object.entries(db().free).map(([id, f]) => `• <@${id}> · ${f.roblox}${f.pos ? ' · ' + f.pos : ''}`);
  await ensureMsg('freeList', c, { embeds: [emb(`Jucători liberi (${items.length})`, items.join('\n') || 'Nimeni deocamdată.')] });
}
async function refreshStandings() {
  const c = chan('clasament'); if (!c) return;
  const t = L.standings(db().teams, db().matches);
  const pad = (s, n) => String(s).padEnd(n).slice(0, n);
  let txt = '```\n#  ' + pad('Echipa', 16) + ' J  V  E  I  GM:GP  DG  Pct\n';
  t.forEach((x, k) => { txt += `${pad(k + 1, 2)} ${pad(x.name, 16)} ${pad(x.J, 2)} ${pad(x.V, 2)} ${pad(x.E, 2)} ${pad(x.I, 2)} ${pad(x.GM + ':' + x.GP, 6)} ${pad(x.DG, 3)} ${x.P}\n` + (k === 7 ? '-- top 8 merg în sferturi --\n' : ''); });
  txt += '```';
  await ensureMsg('standings', c, { embeds: [emb('Clasament, faza de ligă', t.length ? txt : 'Încă nu sunt echipe aprobate.')] });
}
const stageName = { liga: 'Etapa', qf: 'Sferturi', sf: 'Semifinale', final: 'Finala' };
async function refreshProgram() {
  const c = chan('program'); if (!c) return;
  const ms = db().matches;
  if (!ms.length) { await ensureMsg('program', c, { embeds: [emb('Program', 'Programul apare după tragerea la sorți.')] }); return; }
  const groups = {};
  ms.forEach((m) => { const k = m.stage === 'liga' ? `Etapa ${m.round}` : stageName[m.stage]; (groups[k] = groups[k] || []).push(m); });
  let txt = '';
  for (const [k, g] of Object.entries(groups)) {
    txt += `**${k}**\n` + g.map((m) => `\`#${m.id}\` ${fmt(m.time)} · ${teamName(m.home)} ${m.done ? `**${m.hs}-${m.as}**` : 'vs'} ${teamName(m.away)}`).join('\n') + '\n\n';
  }
  await ensureMsg('program', c, { embeds: [emb('Program și rezultate', txt.slice(0, 4000))] });
}

// ───────────────────────── comenzi slash ─────────────────────────
const commands = [
  new SlashCommandBuilder().setName('setup').setDescription('Creează canalele, rolurile și mesajele serverului (admin)').setDefaultMemberPermissions(P.Administrator),
  new SlashCommandBuilder().setName('oferta').setDescription('Trimite o ofertă unui jucător (owner/antrenor)').addUserOption((o) => o.setName('jucator').setDescription('Jucătorul').setRequired(true)),
  new SlashCommandBuilder().setName('elibereaza').setDescription('Elimină un jucător din echipă (owner/antrenor)').addUserOption((o) => o.setName('jucator').setDescription('Jucătorul').setRequired(true)),
  new SlashCommandBuilder().setName('plec').setDescription('Părăsești echipa (doar înainte de blocarea loturilor)'),
  new SlashCommandBuilder().setName('antrenor').setDescription('Dă drept de antrenor unui coleg de echipă (owner)').addUserOption((o) => o.setName('jucator').setDescription('Jucătorul').setRequired(true)),
  new SlashCommandBuilder().setName('echipe').setDescription('Arată echipele înscrise'),
  new SlashCommandBuilder().setName('clasament').setDescription('Arată clasamentul'),
  new SlashCommandBuilder().setName('urna').setDescription('Setează urna unei echipe (staff)')
    .addStringOption((o) => o.setName('echipa').setDescription('Echipa').setRequired(true).setAutocomplete(true))
    .addIntegerOption((o) => o.setName('urna').setDescription('1-4').setRequired(true).setMinValue(1).setMaxValue(4)),
  new SlashCommandBuilder().setName('urne-auto').setDescription('Împarte aleator echipele în 4 urne (staff)'),
  new SlashCommandBuilder().setName('tragere').setDescription('Extrage meciurile fazei de ligă (staff)'),
  new SlashCommandBuilder().setName('program').setDescription('Setează orele fazei de ligă (staff)')
    .addStringOption((o) => o.setName('data').setDescription('Ziua primei etape, AAAA-LL-ZZ').setRequired(true))
    .addStringOption((o) => o.setName('ora').setDescription('Ora primului meci, HH:MM').setRequired(true))
    .addIntegerOption((o) => o.setName('interval').setDescription('Minute între intervale (implicit 30)').setMinValue(10)),
  new SlashCommandBuilder().setName('eliminatorii').setDescription('Creează sferturile din top 8 (staff)')
    .addStringOption((o) => o.setName('data').setDescription('AAAA-LL-ZZ').setRequired(true))
    .addStringOption((o) => o.setName('ora').setDescription('HH:MM').setRequired(true))
    .addIntegerOption((o) => o.setName('interval').setDescription('Minute între meciuri (implicit 40)').setMinValue(10)),
  new SlashCommandBuilder().setName('muta').setDescription('Schimbă ora unui meci (staff)')
    .addIntegerOption((o) => o.setName('meci').setDescription('Numărul meciului').setRequired(true))
    .addStringOption((o) => o.setName('data').setDescription('AAAA-LL-ZZ').setRequired(true))
    .addStringOption((o) => o.setName('ora').setDescription('HH:MM').setRequired(true)),
  new SlashCommandBuilder().setName('rezultat').setDescription('Raportează scorul unui meci (arbitru/staff)')
    .addIntegerOption((o) => o.setName('meci').setDescription('Numărul meciului').setRequired(true))
    .addIntegerOption((o) => o.setName('scor1').setDescription('Goluri echipa 1 (prima din program)').setRequired(true).setMinValue(0))
    .addIntegerOption((o) => o.setName('scor2').setDescription('Goluri echipa 2').setRequired(true).setMinValue(0))
    .addStringOption((o) => o.setName('penalty').setDescription('Doar în eliminatorii, la egalitate: cine câștigă').addChoices({ name: 'Echipa 1', value: 'home' }, { name: 'Echipa 2', value: 'away' })),
].map((c) => c.toJSON());

async function findTeamByUser(userId) {
  const p = db().players[userId];
  return p && p.teamId ? db().teams[p.teamId] : null;
}
const canCoach = (t, userId) => t && (t.ownerId === userId || (t.coaches || []).includes(userId));

async function onCommand(i) {
  const n = i.commandName;
  const guild = i.guild;
  if (n === 'setup') {
    if (!i.memberPermissions.has(P.Administrator)) return say(i, 'Doar administratorii pot rula /setup.');
    await i.deferReply({ flags: EPH });
    const out = await runSetup(guild, i);
    return i.editReply(out.join('\n'));
  }
  if (n === 'clasament') { await i.deferReply({ flags: EPH }); await refreshStandings(); return i.editReply(`Clasamentul este în <#${chId('clasament')}>.`); }
  if (n === 'echipe') {
    const t = teamsApproved();
    const txt = t.map((x) => `• **${teamLabel(x)}** [${x.tag}] · ${rosterOf(x.id).length} jucători · urna ${x.pot || '-'}`).join('\n') || 'Nicio echipă aprobată încă.';
    return i.reply({ embeds: [emb(`Echipe (${t.length}/${db().settings.maxTeams})`, txt)], flags: EPH });
  }
  if (n === 'oferta') {
    await i.deferReply({ flags: EPH });
    const t = await findTeamByUser(i.user.id);
    if (!canCoach(t, i.user.id)) return i.editReply('Doar ownerul sau antrenorul unei echipe aprobate poate trimite oferte.');
    if (locked()) return i.editReply('Transferurile sunt închise (loturile s-au blocat).');
    const target = i.options.getUser('jucator');
    if (target.bot) return i.editReply('Nu poți trimite ofertă unui bot.');
    const tp = db().players[target.id];
    if (tp && tp.teamId) return i.editReply('Jucătorul este deja într-o echipă.');
    if (rosterOf(t.id).length >= db().settings.maxRoster) return i.editReply(`Lotul este plin (${db().settings.maxRoster} jucători).`);
    const id = ++db().seq.offer;
    db().offers[id] = { id, teamId: t.id, userId: target.id, by: i.user.id, status: 'open' }; save();
    const c = chan('oferte');
    const m = await c.send({ content: `<@${target.id}>`, embeds: [emb('Ofertă de transfer', `**${teamLabel(t)}** te invită în echipă.\nTrimisă de <@${i.user.id}>.`)],
      components: [row(btn(`off:ok:${id}`, 'Accept', ButtonStyle.Success), btn(`off:no:${id}`, 'Refuz', ButtonStyle.Danger))] });
    db().offers[id].msgId = m.id; save();
    return i.editReply(`Oferta a fost trimisă în <#${chId('oferte')}>.`);
  }
  if (n === 'plec' || n === 'elibereaza') {
    await i.deferReply({ flags: EPH });
    if (locked()) return i.editReply('Loturile sunt blocate.');
    let userId = i.user.id;
    if (n === 'elibereaza') {
      const t = await findTeamByUser(i.user.id);
      if (!canCoach(t, i.user.id)) return i.editReply('Doar ownerul sau antrenorul poate elibera jucători.');
      userId = i.options.getUser('jucator').id;
      if (db().players[userId]?.teamId !== t.id) return i.editReply('Jucătorul nu este în echipa ta.');
    }
    const p = db().players[userId];
    if (!p || !p.teamId) return i.editReply('Nu ești într-o echipă.');
    const t = db().teams[p.teamId];
    if (t.ownerId === userId) return i.editReply('Ownerul nu poate părăsi echipa.');
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member) { await member.roles.remove([t.roleId, roleId('antrenor')]).catch(() => {}); await setNick(member, null); }
    t.coaches = (t.coaches || []).filter((x) => x !== userId);
    p.teamId = null; save();
    log(`↩️ <@${userId}> a părăsit echipa ${t.name}.`);
    return i.editReply('Gata, jucătorul nu mai este în echipă.');
  }
  if (n === 'antrenor') {
    await i.deferReply({ flags: EPH });
    const t = await findTeamByUser(i.user.id);
    if (!t || t.ownerId !== i.user.id) return i.editReply('Doar ownerul unei echipe poate numi antrenori.');
    const u = i.options.getUser('jucator');
    if (db().players[u.id]?.teamId !== t.id) return i.editReply('Jucătorul trebuie să fie în echipa ta.');
    t.coaches = [...new Set([...(t.coaches || []), u.id])]; save();
    const m = await guild.members.fetch(u.id).catch(() => null);
    if (m) await m.roles.add(roleId('antrenor')).catch(() => {});
    return i.editReply(`<@${u.id}> poate trimite oferte pentru ${t.name}.`);
  }
  // comenzi doar pentru staff / arbitri
  if (['urna', 'urne-auto', 'tragere', 'program', 'eliminatorii', 'muta'].includes(n) && !isStaff(i.member)) return say(i, 'Comandă doar pentru staff.');
  if (n === 'rezultat' && !isRef(i.member)) return say(i, 'Comandă doar pentru arbitri și staff.');

  if (n === 'urna') {
    const t = db().teams[i.options.getString('echipa')];
    if (!t) return say(i, 'Echipă negăsită.');
    t.pot = i.options.getInteger('urna'); save();
    return say(i, `${t.name} este în urna ${t.pot}.`);
  }
  if (n === 'urne-auto') {
    const t = L.shuffle(teamsApproved());
    if (t.length !== db().settings.maxTeams) return say(i, `Sunt necesare ${db().settings.maxTeams} echipe aprobate (acum ${t.length}).`);
    t.forEach((x, k) => { x.pot = Math.floor(k / 4) + 1; }); save();
    return say(i, 'Urnele au fost completate aleator. Verifică cu /echipe, apoi rulează /tragere.');
  }
  if (n === 'tragere') {
    await i.deferReply({ flags: EPH });
    if (db().matches.some((m) => m.stage === 'liga')) return i.editReply('Tragerea a fost deja făcută.');
    const pots = [1, 2, 3, 4].map((p) => teamsApproved().filter((t) => t.pot === p));
    let rounds;
    try { rounds = L.drawLeague(pots); } catch (e) { return i.editReply('Urnele nu sunt complete: ' + e.message + ' Folosește /urna sau /urne-auto.'); }
    rounds.forEach((r, ri) => r.forEach(([a, b]) => { db().matches.push({ id: ++db().seq.match, stage: 'liga', round: ri + 1, home: a.id, away: b.id, done: false }); }));
    save();
    const c = chan('tragerea_la_sorți');
    await c.send({ embeds: [emb('Urnele', pots.map((p, k) => `**Urna ${k + 1}:** ${p.map((t) => teamLabel(t)).join(', ')}`).join('\n'))] });
    for (let r = 1; r <= 4; r++) {
      await c.send({ embeds: [emb(`Etapa ${r}`, db().matches.filter((m) => m.round === r && m.stage === 'liga').map((m) => `\`#${m.id}\` ${teamName(m.home)} vs ${teamName(m.away)}`).join('\n'))] });
    }
    await refreshProgram();
    return i.editReply('Tragerea a fost făcută. Setează orele cu /program.');
  }
  if (n === 'program') {
    await i.deferReply({ flags: EPH });
    if (!db().matches.some((m) => m.stage === 'liga')) return i.editReply('Fă mai întâi /tragere.');
    let start;
    try { start = L.parseDateTime(i.options.getString('data'), i.options.getString('ora'), db().settings.tz); } catch (e) { return i.editReply(e.message); }
    L.scheduleLeague(db().matches, start, i.options.getInteger('interval') || 30);
    db().matches.forEach((m) => { if (m.stage === 'liga') m.reminded = false; });
    save(); await refreshProgram();
    return i.editReply(`Program setat, vezi <#${chId('program')}>.`);
  }
  if (n === 'muta') {
    await i.deferReply({ flags: EPH });
    const m = db().matches.find((x) => x.id === i.options.getInteger('meci'));
    if (!m) return i.editReply('Meci negăsit.');
    try { m.time = L.parseDateTime(i.options.getString('data'), i.options.getString('ora'), db().settings.tz).toISOString(); } catch (e) { return i.editReply(e.message); }
    m.reminded = false; save(); await refreshProgram();
    return i.editReply(`Meciul #${m.id} este acum ${fmt(m.time)}.`);
  }
  if (n === 'eliminatorii') {
    await i.deferReply({ flags: EPH });
    const liga = db().matches.filter((m) => m.stage === 'liga');
    if (!liga.length || liga.some((m) => !m.done)) return i.editReply('Faza de ligă nu s-a terminat.');
    if (db().matches.some((m) => m.stage === 'qf')) return i.editReply('Sferturile există deja.');
    let start;
    try { start = L.parseDateTime(i.options.getString('data'), i.options.getString('ora'), db().settings.tz); } catch (e) { return i.editReply(e.message); }
    const step = (i.options.getInteger('interval') || 40) * 60000;
    L.quarterPairs(L.standings(db().teams, db().matches)).forEach(([a, b], k) => {
      db().matches.push({ id: ++db().seq.match, stage: 'qf', round: 1, slot: k + 1, home: a, away: b, done: false, time: new Date(start.getTime() + k * step).toISOString() });
    });
    db().koStep = step; save(); await refreshProgram();
    await sendTo('anunțuri', { embeds: [emb('Sferturile de finală sunt stabilite', db().matches.filter((m) => m.stage === 'qf').map((m) => `\`#${m.id}\` ${fmt(m.time)} · ${teamName(m.home)} vs ${teamName(m.away)}`).join('\n'))] });
    return i.editReply('Sferturile au fost create.');
  }
  if (n === 'rezultat') {
    await i.deferReply({ flags: EPH });
    const m = db().matches.find((x) => x.id === i.options.getInteger('meci'));
    if (!m) return i.editReply('Meci negăsit.');
    const hs = i.options.getInteger('scor1'), as = i.options.getInteger('scor2'), pen = i.options.getString('penalty');
    if (m.stage !== 'liga' && hs === as && !pen) return i.editReply('În eliminatorii nu există egal: completează și "penalty" (cine câștigă).');
    m.hs = hs; m.as = as; m.pen = hs === as && pen ? (pen === 'home' ? m.home : m.away) : null; m.done = true; save();
    await sendTo('rezultate', { embeds: [emb(`Rezultat · ${m.stage === 'liga' ? 'Etapa ' + m.round : stageName[m.stage]}`, `\`#${m.id}\` **${teamName(m.home)} ${hs}-${as} ${teamName(m.away)}**${m.pen ? `\nCâștigă la departajare: **${teamName(m.pen)}**` : ''}\nRaportat de <@${i.user.id}>`)] });
    await afterResult(m);
    return i.editReply('Rezultat salvat.');
  }
}

async function afterResult(m) {
  await refreshStandings(); await refreshProgram();
  const ms = db().matches;
  if (m.stage === 'liga' && ms.filter((x) => x.stage === 'liga').every((x) => x.done)) {
    const top = L.standings(db().teams, ms).slice(0, 8).map((x, k) => `${k + 1}. ${x.name}`).join('\n');
    await sendTo('anunțuri', { embeds: [emb('Faza de ligă s-a încheiat', 'Primele 8 echipe merg în sferturi:\n' + top)] });
    await sendTo('staff_chat', { content: 'Faza de ligă s-a încheiat. Rulează `/eliminatorii data ora` ca să creezi sferturile.' });
  }
  const step = db().koStep || 2400000;
  const next = (from, to, pairs) => {
    const prev = ms.filter((x) => x.stage === from).sort((a, b) => a.slot - b.slot);
    if (prev.length && prev.every((x) => x.done) && !ms.some((x) => x.stage === to)) {
      const base = new Date(prev[prev.length - 1].time).getTime() + step;
      pairs(prev).forEach(([a, b], k) => ms.push({ id: ++db().seq.match, stage: to, round: 1, slot: k + 1, home: a, away: b, done: false, time: new Date(base + k * step).toISOString() }));
      save();
      return true;
    }
    return false;
  };
  const w = L.winnerOf;
  if (next('qf', 'sf', (q) => [[w(q[0]), w(q[3])], [w(q[1]), w(q[2])]])) {
    await refreshProgram();
    await sendTo('anunțuri', { embeds: [emb('Semifinalele sunt stabilite', ms.filter((x) => x.stage === 'sf').map((x) => `\`#${x.id}\` ${fmt(x.time)} · ${teamName(x.home)} vs ${teamName(x.away)}`).join('\n'))] });
  }
  if (next('sf', 'final', (s) => [[w(s[0]), w(s[1])]])) {
    await refreshProgram();
    const f = ms.find((x) => x.stage === 'final');
    await sendTo('anunțuri', { embeds: [emb('Marea finală', `\`#${f.id}\` ${fmt(f.time)} · **${teamName(f.home)} vs ${teamName(f.away)}**`)] });
  }
  if (m.stage === 'final') {
    const champ = db().teams[L.winnerOf(m)];
    await sendTo('anunțuri', { content: `<@&${champ.roleId}>`, embeds: [emb('🏆 Campioana CLC', `**${teamLabel(champ)}** câștigă Champions League Winter Cup!`)] });
    for (const uid of rosterOf(champ.id)) {
      const mem = await G().members.fetch(uid).catch(() => null);
      if (mem) await mem.roles.add(roleId('campion')).catch(() => {});
    }
  }
}

// ───────────────────────── autocomplete ─────────────────────────
async function onAuto(i) {
  const q = (i.options.getFocused() || '').toLowerCase();
  await i.respond(teamsApproved().filter((t) => t.name.toLowerCase().includes(q)).slice(0, 25).map((t) => ({ name: teamLabel(t).slice(0, 100), value: t.id })));
}

// ───────────────────────── butoane ─────────────────────────
async function onButton(i) {
  const [kind, act, arg] = i.customId.split(':');
  if (kind === 'reg' && act === 'open') {
    if (Object.values(db().teams).some((t) => t.ownerId === i.user.id && t.status !== 'rejected')) return say(i, 'Ai deja o echipă înscrisă sau în așteptare.');
    return i.showModal(modal('reg:modal', 'Înscriere echipă', [
      { id: 'name', label: 'Numele echipei', max: 40 }, { id: 'tag', label: 'Prescurtare (2-4 litere)', max: 4, ph: 'ex. CFR' },
      { id: 'league', label: 'Liga din care provii', max: 40, ph: 'ex. Liga rom orange' },
      { id: 'roblox', label: 'Link grup Roblox / nume owner Roblox', max: 100 },
      { id: 'logo', label: 'Link logo (imagine), opțional', max: 200, req: false }]));
  }
  if (kind === 'fa' && act === 'open') {
    if (db().players[i.user.id]?.teamId) return say(i, 'Ești deja într-o echipă.');
    return i.showModal(modal('fa:modal', 'Jucător liber', [
      { id: 'roblox', label: 'Numele tău de Roblox', max: 40 }, { id: 'pos', label: 'Poziția preferată', max: 30, req: false, ph: 'ex. atacant' }]));
  }
  if (kind === 'fa' && act === 'leave') {
    delete db().free[i.user.id]; save(); await i.deferReply({ flags: EPH });
    await i.member.roles.remove(roleId('liber')).catch(() => {}); await refreshFreeList();
    return i.editReply('Ai ieșit de pe lista de jucători liberi.');
  }
  if (kind === 'off') {
    const o = db().offers[arg];
    if (!o || o.status !== 'open') return say(i, 'Oferta nu mai este valabilă.');
    if (i.user.id !== o.userId) return say(i, 'Oferta nu este pentru tine.');
    await i.deferReply({ flags: EPH });
    const t = db().teams[o.teamId];
    if (act === 'no') {
      o.status = 'refused'; save();
      await i.message.edit({ components: [], embeds: [emb('Ofertă refuzată', `<@${o.userId}> a refuzat oferta ${teamLabel(t)}.`)] }).catch(() => {});
      return i.editReply('Ai refuzat oferta.');
    }
    if (locked()) return i.editReply('Transferurile sunt închise.');
    if (db().players[o.userId]?.teamId) return i.editReply('Ești deja într-o echipă.');
    if (rosterOf(t.id).length >= db().settings.maxRoster) return i.editReply('Lotul echipei este plin.');
    o.status = 'accepted';
    const p = db().players[o.userId] || (db().players[o.userId] = {});
    p.teamId = t.id; delete db().free[o.userId]; save();
    await i.member.roles.add(t.roleId).catch(() => {}); await i.member.roles.remove(roleId('liber')).catch(() => {});
    await setNick(i.member, t.tag);
    await i.message.edit({ components: [], embeds: [emb('Transfer confirmat', `<@${o.userId}> a semnat cu **${teamLabel(t)}**.`)] }).catch(() => {});
    await refreshFreeList(); log(`✅ <@${o.userId}> a semnat cu ${t.name}.`);
    return i.editReply(`Bine ai venit la ${t.name}!`);
  }
  if (kind === 'reg' && (act === 'ok' || act === 'no')) {
    if (!isStaff(i.member)) return say(i, 'Doar staff-ul aprobă înscrierile.');
    const t = db().teams[arg];
    if (!t || t.status !== 'pending') return say(i, 'Cererea nu mai este în așteptare.');
    await i.deferReply({ flags: EPH });
    if (act === 'no') {
      t.status = 'rejected'; save();
      await i.message.edit({ components: [], embeds: [emb('Înscriere respinsă', `${teamLabel(t)} · decis de <@${i.user.id}>`)] }).catch(() => {});
      return i.editReply('Respinsă.');
    }
    if (teamsApproved().length >= db().settings.maxTeams) return i.editReply(`Sunt deja ${db().settings.maxTeams} echipe aprobate.`);
    const guild = i.guild;
    const role = await guild.roles.create({ name: teamLabel(t).slice(0, 100), color: COLOR, mentionable: true, reason: 'Echipă CLC' });
    if (t.logo) await role.setIcon(t.logo).catch(() => {}); // necesită boost nivel 2
    const owner = await guild.members.fetch(t.ownerId).catch(() => null);
    const ow = [{ id: guild.id, deny: [P.ViewChannel] }, { id: role.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles] },
      { id: roleId('staff'), allow: [P.ViewChannel, P.SendMessages] }, { id: roleId('moderator'), allow: [P.ViewChannel, P.SendMessages] }];
    let cat = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === 'ECHIPE');
    if (!cat) cat = await guild.channels.create({ name: 'ECHIPE', type: ChannelType.GuildCategory, permissionOverwrites: [{ id: guild.id, deny: [P.ViewChannel] }] });
    const tc = await guild.channels.create({ name: `echipa-${t.tag.toLowerCase()}`, type: ChannelType.GuildText, parent: cat.id, permissionOverwrites: ow });
    t.status = 'approved'; t.roleId = role.id; t.channelId = tc.id; t.coaches = [];
    db().players[t.ownerId] = Object.assign(db().players[t.ownerId] || {}, { teamId: t.id });
    delete db().free[t.ownerId]; save();
    if (owner) { await owner.roles.add([role.id, roleId('owner')]).catch(() => {}); await owner.roles.remove(roleId('liber')).catch(() => {}); await setNick(owner, t.tag); }
    await i.message.edit({ components: [], embeds: [emb('Înscriere aprobată', `${teamLabel(t)} · aprobat de <@${i.user.id}>`)] }).catch(() => {});
    await tc.send(`Bine ați venit, <@${t.ownerId}>! Aici vorbește echipa. Trimite oferte cu \`/oferta\`. Lotul trebuie să aibă ${db().settings.minRoster}-${db().settings.maxRoster} jucători până pe 24 decembrie.`);
    await sendTo('anunțuri', { content: `🏆 **${teamLabel(t)}** s-a înscris în turneu! (${teamsApproved().length}/${db().settings.maxTeams})` });
    await refreshStandings();
    return i.editReply('Echipa a fost aprobată, rolul și canalul au fost create.');
  }
  if (kind === 'tic' && act === 'open') {
    await i.deferReply({ flags: EPH });
    const name = `contestatie-${i.user.username}`.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 90);
    const ex = i.guild.channels.cache.find((c) => c.name === name);
    if (ex) return i.editReply(`Ai deja un tichet deschis: <#${ex.id}>`);
    const parent = chan('contestații')?.parentId;
    const c = await i.guild.channels.create({ name, type: ChannelType.GuildText, parent, permissionOverwrites: [
      { id: i.guild.id, deny: [P.ViewChannel] }, { id: i.user.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles] },
      { id: roleId('staff'), allow: [P.ViewChannel, P.SendMessages] }, { id: roleId('moderator'), allow: [P.ViewChannel, P.SendMessages] }, { id: roleId('arbitru'), allow: [P.ViewChannel, P.SendMessages] }] });
    await c.send({ content: `<@${i.user.id}> <@&${roleId('staff')}>`, embeds: [emb('Tichet de contestație', 'Scrie meciul (#număr), ce s-a întâmplat și trimite dovezi (capturi sau clip). Un membru al staff-ului răspunde.')], components: [row(btn('tic:close', 'Închide tichetul', ButtonStyle.Secondary))] });
    return i.editReply(`Tichet deschis: <#${c.id}>`);
  }
  if (kind === 'tic' && act === 'close') {
    if (!isRef(i.member) && !i.channel.permissionsFor(i.user).has(P.SendMessages)) return say(i, 'Nu poți închide acest tichet.');
    await i.reply({ content: 'Tichetul se închide în 5 secunde.' });
    setTimeout(() => i.channel.delete().catch(() => {}), 5000);
  }
}

// ───────────────────────── formulare ─────────────────────────
async function onModal(i) {
  if (i.customId === 'reg:modal') {
    await i.deferReply({ flags: EPH });
    const f = (k) => i.fields.getTextInputValue(k).trim();
    const name = f('name'), tag = f('tag').toUpperCase(), league = f('league'), roblox = f('roblox');
    let logo = ''; try { logo = f('logo'); } catch {}
    if (!/^[A-Z0-9]{2,4}$/.test(tag)) return i.editReply('Prescurtarea trebuie să aibă 2-4 litere sau cifre, fără spații.');
    if (Object.values(db().teams).some((t) => t.status !== 'rejected' && (t.name.toLowerCase() === name.toLowerCase() || t.tag === tag))) return i.editReply('Există deja o echipă cu acest nume sau această prescurtare.');
    if (logo && !/^https?:\/\//.test(logo)) logo = '';
    const id = ++db().seq.team;
    db().teams[id] = { id, name, tag, league, roblox, logo, ownerId: i.user.id, status: 'pending', coaches: [] }; save();
    await sendTo('aprobări_echipe', { embeds: [emb('Cerere nouă de înscriere', `**${name}** [${tag}]\nLiga: ${league}\nRoblox: ${roblox}\nOwner: <@${i.user.id}>${logo ? `\nLogo: ${logo}` : ''}`)],
      components: [row(btn(`reg:ok:${id}`, 'Aprobă', ButtonStyle.Success), btn(`reg:no:${id}`, 'Respinge', ButtonStyle.Danger))] });
    return i.editReply('Cererea a fost trimisă staff-ului. Primești rolul echipei după aprobare.');
  }
  if (i.customId === 'fa:modal') {
    await i.deferReply({ flags: EPH });
    db().free[i.user.id] = { roblox: i.fields.getTextInputValue('roblox').trim(), pos: i.fields.getTextInputValue('pos').trim() };
    save();
    await i.member.roles.add(roleId('liber')).catch(() => {});
    await refreshFreeList();
    return i.editReply(`Ești pe lista de jucători liberi, vezi <#${chId('jucători_liberi')}>.`);
  }
}

// ───────────────────────── intrări și răspunsuri automate ─────────────────────────
client.on('guildMemberAdd', async (member) => {
  if (member.user.bot) return;
  db().players[member.id] = db().players[member.id] || { teamId: null, base: member.user.globalName || member.user.username };
  save();
  if (roleId('jucator')) await member.roles.add(roleId('jucator')).catch(() => {});
  await setNick(member, db().teams[db().players[member.id].teamId]?.tag || null);
  log(`➕ ${member.user.tag} a intrat în server.`);
});
client.on('guildMemberRemove', (m) => log(`➖ ${m.user.tag} a ieșit din server.`));

const AUTO = [
  [/cum (m[ăa] )?([îi]nscriu|particip)|[îi]nscrier/i, () => `Ownerii înscriu echipa în <#${chId('înscrie_echipa')}> (formular, aprobare de staff). Înscrierea este gratuită, până pe 23 decembrie.`],
  [/premi/i, () => 'Premii de 1.000 lei: 600 campioana, 250 finalista, 150 MVP-ul turneului.'],
  [/c[âa]nd (se )?joac[ăa]|program|ora meci/i, () => `Programul este în <#${chId('program')}>. Faza de ligă: 26–29 decembrie, eliminatoriile și finala: 30 decembrie.`],
  [/regulament|reguli/i, () => `Regulamentul este în <#${chId('regulament')}>.`],
  [/jucator liber|jucător liber|caut echip|nu am echip|cum semnez|oferta|ofert[ăa]/i, () => `Dacă nu ai echipă, intră pe lista din <#${chId('jucători_liberi')}>; antrenorii îți trimit oferte în <#${chId('oferte')}>.`],
  [/clasament|puncte/i, () => `Clasamentul este în <#${chId('clasament')}>.`],
  [/format|c[âa]te meciuri|cum se joac/i, () => 'Faza de ligă: fiecare echipă joacă 4 meciuri cu 4 adversari diferiți. Top 8 merg în sferturi, apoi semifinale și finală. Se joacă 4v4.'],
  [/arbitru|contesta/i, () => `Contestațiile se fac prin tichet în <#${chId('contestații')}>.`],
  [/logo|sigl[ăa]/i, () => 'Echipele joacă cu logoul ligii lor sau cu numele ligii în paranteză. Logoul se trimite la înscriere.'],
];
const cooldown = new Map();
client.on('messageCreate', async (msg) => {
  if (msg.author.bot || !msg.guild || msg.content.length < 4) return;
  const c = msg.channel;
  if (![chId('chat_general'), chId('caut_echipă'), chId('ajutor')].includes(c.id)) return;
  const now = Date.now();
  if ((cooldown.get(c.id) || 0) > now - 20000) return;
  for (const [re, fn] of AUTO) {
    if (re.test(msg.content)) {
      cooldown.set(c.id, now);
      return msg.reply({ content: fn(), allowedMentions: { repliedUser: false } }).catch(() => {});
    }
  }
});

// ───────────────────────── reminder-e meci ─────────────────────────
setInterval(async () => {
  try {
    const now = Date.now();
    for (const m of db().matches) {
      if (m.done || m.reminded || !m.time) continue;
      const diff = new Date(m.time).getTime() - now;
      if (diff <= 30 * 60000 && diff > -10 * 60000) {
        m.reminded = true; save();
        const a = db().teams[m.home], b = db().teams[m.away];
        await sendTo('anunțuri', { content: `<@&${a.roleId}> <@&${b.roleId}> <@&${roleId('arbitru')}>`,
          embeds: [emb('⏰ Meci în 30 de minute', `\`#${m.id}\` **${a.name} vs ${b.name}**\nIntrați pe server cu 15 minute înainte. Începe la ${fmt(m.time)}.`)] });
      }
    }
  } catch (e) { console.error('reminder', e); }
}, 60000);

// ───────────────────────── pornire ─────────────────────────
let started = false;
async function onReady() {
  if (started) return; started = true;
  console.log(`Conectat ca ${client.user.tag}`);
  const g = G();
  if (!g) return console.error('Botul nu este pe niciun server. Adaugă-l cu linkul de invitație.');
  await g.commands.set(commands);
  await g.roles.fetch(); await g.channels.fetch();
  console.log(`Comenzi înregistrate pe ${g.name}.`);
}
client.once('clientReady', onReady);
client.once('ready', onReady);
client.on('interactionCreate', async (i) => {
  try {
    if (i.isChatInputCommand()) return await onCommand(i);
    if (i.isAutocomplete()) return await onAuto(i);
    if (i.isButton()) return await onButton(i);
    if (i.isModalSubmit()) return await onModal(i);
  } catch (e) {
    console.error(e);
    try { await say(i, '❌ A apărut o eroare: ' + e.message); } catch {}
  }
});
client.on('error', console.error);
process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
client.login(TOKEN);
