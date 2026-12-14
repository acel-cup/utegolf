# ACEL CUP

Statisk nettside på GitHub Pages med Supabase som database og innlogging.

## Sider
- `index.html` – forside: nøkkeltall, månedens leaderboard (velg måned), sammenlagt, månedsvinnere, høydepunkter, siste runder og deltakere
- `register.html` – innlogging, spillerprofil og registrering av runde i tre steg (oppsett → hull for hull → sjekk og lagre)
- `eclectic.html`, `spiller.html`, `regler.html`, `faq.html`, `kontakt.html`, `personvern.html`
- `admin.html` – adminpanel for filtrering, retting og sletting av runder

## Felles filer
- `assets/cup.css` – meny, bunnmeny på mobil og footer (felles for alle sider)
- `assets/cup.js` – markerer aktiv side og viser hvem som er innlogget
- `manifest.webmanifest` + `assets/icon-*.png` – gjør at siden kan legges på hjemskjermen som en app

Menyen og footeren står i hver HTML-fil. Endres menyen, må den endres i alle filene.

## Registrering av runde
- Bane, tee, markør og handicap foreslås fra forrige runde.
- Tastaturet hopper automatisk til neste hull når et antall slag er valgt. Tall 1–9 på tastaturet virker også på PC.
- En påbegynt runde lagres i nettleseren (`localStorage`, nøkkel `cup.roundDraft`), så den overlever at telefonen går i dvale.
- Beregningen (`computeRoundResult`) og dataene som lagres i `rounds` er uendret.

## Supabase
- URL: `https://geduwhzlwdphouslxhsd.supabase.co`
- Publishable key: lagt inn i filene
- Tabeller: `players`, `rounds`, `admin_users`

For at admin-sletting skal fungere, må `admin_users` være satt opp i Supabase.

## Kjør lokalt
```bash
python3 -m http.server 3000
```
