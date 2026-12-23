# jeżyk Galeria + Portfolio (Cloudflare Workers + R2 + D1)

Prywatne galerie klientów (**0 zł opłat za transfer/egress**) oraz dopasowana strona wizytówka / portfolio dla Twojego studia fotograficznego.

## Funkcje
- **Wizytówka / Portfolio (`/`)**: styl editorial (alabaster, antracyt, szampańskie złoto), Hero z okładką, filtrowane Portfolio, O studiu, Oferta, Strefa Klienta (wejście kodem/nazwą galerii) oraz formularz Kontakt (zapis do D1). Dane studia (nazwa, telefon, e-mail, social media, opis) konfiguruje się prywatnie przez `PUT /api/admin/profile` lub zmienne Cloudflare — nigdy nie zapisuj danych osobowych w publicznym repozytorium Git.
- **Prywatna Galeria Klienta (`/g/<slug>` lub `galeria.<domena>/<slug>`)**:
  - pełnoekranowa okładka hero, brama hasła (PBKDF2 + podpisane ciasteczka HttpOnly HMAC-SHA256), nagłówki `noindex, nofollow`,
  - zakładki rozdziałów (`Zajawka ★`, sceny, wszystkie), responsywna siatka masonry (desktop + smartfon),
  - pełnoekranowy Lightbox (klawiatura + gesty swipe),
  - zaznaczanie ulubionych zdjęć serduszkiem `♥` i zakładka **Ulubione** z szybkim pobieraniem zaznaczonych kadrów (`↓ Pobierz zaznaczone (.ZIP)` → `/g/<slug>/download.zip?only=favorites`) oraz opcjonalną wysyłką listy ulubionych do aplikacji `jeżyk`,
  - pobieranie pojedynczych zdjęć i strumieniowe pobieranie całej galerii `.ZIP` (zero buforowania w RAM) oraz kontrola daty wygaśnięcia galerii.

## Uruchomienie lokalne (100% offline / bez konta Cloudflare)

```bash
cd galeria-worker
npm install
copy .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

Serwer uruchomi się pod `http://127.0.0.1:8787`:
- Wizytówka: `http://127.0.0.1:8787/`
- Panel w aplikacji `jeżyk`: zakładka **Galerie & Dysk** → Adres: `http://127.0.0.1:8787`, Admin Token z `.dev.vars`.

## Wdrożenie na Cloudflare (darmowy plan `*.workers.dev` → potem własna domena `.pl`)

1. Zaloguj się raz do Cloudflare:
   ```bash
   npx wrangler login
   ```
2. Utwórz bazę D1 i bucket R2:
   ```bash
   npx wrangler d1 create jezyk-galeria-db
   npx wrangler r2 bucket create jezyk-galeria-photos
   ```
   Wklej otrzymane `database_id` do `wrangler.jsonc`.
3. Zastosuj migrację schematu bazy na produkcji:
   ```bash
   npm run db:migrate:remote
   ```
4. Ustaw sekrety (nigdy nie wpisuj ich do kodu):
   ```bash
   npx wrangler secret put ADMIN_TOKEN
   npx wrangler secret put SESSION_SECRET
   ```
5. Wdróż jednym poleceniem:
   ```bash
   npm run deploy
   ```
6. (Opcjonalnie później) Podłącz własną domenę w panelu Cloudflare Workers → Triggers → Custom Domains:
   - `twojadomena.pl` (wizytówka + `/g/<slug>`)
   - `galeria.twojadomena.pl` (automatyczny routing subdomeny `galeria.<domena>/<slug>`)

## Testy
```bash
npm run typecheck
npm test
npm run deploy:dry-run
```
