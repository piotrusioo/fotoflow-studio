<p align="center">
  <img src="web/logo.png" width="112" alt="jeżyk" />
</p>

<h1 align="center">jeżyk</h1>

<p align="center">
  <strong>Ostry jak igiełki</strong> — lokalna, darmowa (<strong>0 zł</strong>) pracownia fotograficzna do automatycznej selekcji RAW, 16-bitowej obróbki z odszumianiem bez rozmazania, eksportu Lightroom XMP oraz publikacji w jeżyk Galeria i na Dysku Google.
</p>

---

## Instalacja / naprawa na Macu (macOS) — 1 komenda (zalecane)

Otwórz **Terminal**, wklej poniższą komendę i zatwierdź (`Enter` lub `Control + M`):

```bash
curl -fsSL https://raw.githubusercontent.com/piotrusioo/jezyk/main/install_macos.sh | bash
```

Komenda automatycznie:
- pobierze/zaktualizuje najnowszą wersję **jeżyk** do `~/jezyk` (z zachowaniem ustawień i bazy sesji),
- przygotuje środowisko Python (gotowe pakiety binarne — bez zawieszania się na kompilacji i z działającymi certyfikatami HTTPS do auto-aktualizacji),
- usunie blokady Gatekeepera, zbuduje i podpisze lokalnie **`jeżyk.app`** ze złotą ikoną na **Biurku** oraz od razu uruchomi program.

### Instalacja ręczna (opcjonalna)
1. Zainstaluj **Python 3.12** z https://www.python.org/downloads/macos/ (lub `brew install python@3.12`).
2. Pobierz **[jeżyk (ZIP)](https://github.com/piotrusioo/jezyk/archive/refs/heads/main.zip)** (albo `git clone https://github.com/piotrusioo/jezyk.git ~/jezyk`).
3. W folderze uruchom `bash utworz_skrot_macos.command` — na Biurku pojawi się **`jeżyk.app`** ze złotym logo (możesz ją przeciągnąć do Docka).

---

## Instalacja na Windows 11
1. Zainstaluj **Python 3.11+** z https://www.python.org/downloads/ (zaznacz *Add python.exe to PATH*).
2. Pobierz ZIP lub sklonuj repozytorium:
   ```powershell
   git clone https://github.com/piotrusioo/jezyk.git
   ```
3. Kliknij dwukrotnie **`utworz_skrot_windows.bat`**, aby dodać ikonę **`jeżyk`** na Pulpicie, a potem uruchamiaj z niej (lub przez **`start_windows.bat`**).

---

## Co potrafi `jeżyk`?
- **Pełny 16-bitowy pipeline RAW (LibRaw):** obsługa `.ARW`, `.CR3`/`.CR2`, `.NEF`, `.RAF`, `.DNG`, `.ORF`, `.RW2` + JPG. Podgląd `DHT`, eksport `DCB`, dokładna krzywa sRGB ICC, JPEG **4:4:4** (zero rozmazania i aliasingu Bayera).
- **Odszumianie Guided Filter (zero plastiku):** usuwa szum kolorowy w `Cb/Cr` przy 100% nietkniętej ostrości luminancji `Y`, a ziarno wysokiego ISO wygładza wyłącznie w ciemnych, gładkich strefach.
- **Inteligentna selekcja AI:** ostrość oczu, mrugnięcia (detektor OpenCV YuNet), deduplikacja serii, balans scen, obsługa podfolderów (`35` + `85`) i korekta zegara między 2 aparatami.
- **Multi-folder (2+ dyski / karty SD):** łączenie zdjęć z różnych dysków chronologicznie po EXIF, deduplikacja plików i par RAW+JPG oraz korekta zegara per folder i aparat.
- **Sesje i Finanse (lokalna baza SQLite poza folderem programu):** kalendarz z ostrzeżeniami o kolizjach, 1 sesja → wiele terminów, albumy (sztuki, koszt, status), rozliczenia **Faktura / Bez faktury**, wpłaty w ratach, limit przychodu, eksport CSV (Excel) i `.ics`, szablony wiadomości i tryb `👁 Ukryj kwoty`.
- **16 wbudowanych profili stylu + własne presety:** porównanie **Przed / Po**, porównywarka **wszystkich stylów**, histogram RGB, obrót 90° (`[` / `]`), ręczne prostowanie `±10°`, proporcje `3:2 / 4:5 / 1:1`, suwaki *Temp / Tint / Światła / Cienie / Kontrast* z synchronizacją (`Na scenę` / `Na wybrane` / `Na całą sesję`), `Ctrl+Z`, `Ctrl+C`/`Ctrl+V` i zapisem jako profil.
- **Gotowy eksport:** paczka **Zajawka ★ (2048px Social Media)**, szybkie **Tylko Zajawka ★** / **Tylko .XMP**, opcjonalna **kopia Web 3000px**, znak wodny proofing, import wyborów klienta, bezpieczne pliki **`.xmp`** dla Lightroom Classic (domyślnie kopia `.xmp.bak`) oraz kopia na **Dysk Google #2**.
- **jeżyk Galeria + Wizytówka (`galeria-worker/`, Cloudflare Workers + R2 + D1):** własna, luksusowa galeria klientów (**0 zł opłat za transfer/egress**) z okładką, bramą hasła, zaznaczaniem ulubionych zdjęć serduszkami (`♥`) i pobieraniem zaznaczonych lub całej galerii w `.ZIP`, panelem wygenerowanych galerii (data utworzenia, odliczanie dni ważności, szybkie przedłużanie) + konfigurowalna strona portfolio (instrukcja wdrożenia w [galeria-worker/README.md](galeria-worker/README.md)).

## Najważniejsze skróty klawiszowe (pełna lista w zakładce `Poradnik (?)`)
| Skrót | Działanie |
|---|---|
| `Scroll` | Poprzednie / następne zdjęcie w Lupie (oraz przewijanie paska miniatur) |
| `Ctrl + Scroll` | Płynne przybliżanie **pod kursorem** (`100%`–`300%`, na Macu również gest szczypania) |
| `←` / `→` | Poprzednie / następne zdjęcie |
| `Spacja` | Włącz / wyłącz podział **Przed / Po** |
| `Z` | Powiększenie **100% (1:1)** (HiDPI / Retina) |
| `A` | **Oczy 1:1** — centruje Lupę na wykrytej twarzy (powtórz by przełączyć osobę) |
| `P` / `X` | Wybierz / Odrzuć zdjęcie |
| `B` | Przełącz czarno-białe (**B&W**) |
| `F` | Dodaj / usuń z paczki **Zajawka ★** |
| `[` / `]` | Obrót zdjęcia o **90°** w lewo / w prawo |
| `Ctrl+Z` | **Cofnij** ostatnią zmianę |
| `Ctrl+C` / `Ctrl+V` | Kopiuj / wklej korekty zdjęcia |
| `Shift+klik` | Zaznacz wiele zdjęć w **Siatce (G)** |
| `C` | **Porównaj serię** obok siebie |
| `5` | Porównaj **wszystkie profile stylu** obok siebie |
| `E` / `G` | Lupa / Siatka |
| `?` | Otwórz / zamknij zakładkę **Poradnik** |
