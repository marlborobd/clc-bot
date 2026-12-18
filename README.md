# Bot CLC (Champions League Winter Cup)

Bot Discord în română pentru turneu: roluri și poreclă automate, înscriere echipe, jucători liberi, oferte, tragere la sorți, program, rezultate, clasament, reminder-e, tichete și răspunsuri automate.

## Variabile (Railway › Variables)
- `DISCORD_TOKEN`: tokenul botului (se scrie doar în Railway, niciodată în cod sau în chat)
- `DATA_DIR`: `/data` (folderul volumului Railway, ca datele să nu se piardă la redeploy)
- `GUILD_ID`: opțional, ID-ul serverului (dacă botul e pe mai multe servere)

## Railway
1. New Project › Deploy from GitHub repo (sau `railway up`).
2. Adaugă un **Volume** montat la `/data`.
3. Setează variabilele de mai sus. Start command: `npm start` (se detectează automat).
4. În Discord rulează `/setup`.

## Ordinea comenzilor
`/setup` → (echipele se înscriu și sunt aprobate) → `/urne-auto` (sau `/urna`) → `/tragere` → `/program data ora` → `/rezultat` după fiecare meci → `/eliminatorii data ora` după faza de ligă.
