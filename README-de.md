# MediaDex
### Deine persönliche Medienbibliothek & Katalog-Manager

[![Lizenz](https://img.shields.io/badge/Lizenz-Apache%202.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/xatosyl/MediaDex?color=2563eb)](https://github.com/xatosyl/MediaDex/releases)
[![Docker](https://img.shields.io/badge/Docker-amd64%20%7C%20arm64-0ea5e9.svg)](https://github.com/xatosyl/MediaDex/pkgs/container/mediadex)

**MediaDex** ist kein Streaming-Server, sondern ein blitzschneller, offline-fähiger Katalog (schlankes Alpine-Docker-Image, SQLite, zero bloat) speziell für Filme und Serien auf **externen Festplatten, Blu-rays, DVDs und Offline-Archiven**.

Cover, Inhaltsangaben, Schauspieler, Bewertungen und Trailer werden automatisch über TMDB geladen und lokal gespeichert — so bleibt deine Sammlung auch dann jederzeit durchsuchbar, wenn die Festplatten im Schrank liegen.

*[English version](README.md)*

![MediaDex Kachelansicht](docs/screenshots/grid.jpg)

---

## 🚀 Funktionen

* **Offline-First Architektur:** Nach der Einrichtung ist kein permanenter Internetzugang erforderlich (lokale Assets & Datenbank).
* **Umfassendes Medien-Management:** Katalogisieren Sie Filme und Serien über verschiedene Lagerorte hinweg (z. B. "HDD 01", "Regal B", "Archiv").
* **Automatische Metadaten:** Bezieht Cover, Inhaltsangaben, Schauspieler, Bewertungen, Trailer und Jahrgänge vollautomatisch über die „The Movie Database“ (TMDB) API.
* **Visuelle Bibliothek:** Moderne Rasteransicht mit Lazy-Loading, Qualitäts-Tags (4K, HDR, Dolby Atmos), Titel- & Schauspieler-Suche sowie klickbaren Schauspieler-Pills im Detail-Modal.
* **Filter:** Nach Typ, Medium, Speicherort (mit Anzahl der Einträge), Qualität, HDR, Ton und Jahr, dazu eine Ansicht
  mehrfach vorhandener Titel. Die Filter stehen in der Adresszeile, Neuladen und Lesezeichen behalten die Ansicht.
* **Benutzerfreundlich:** Unterstützung für Dark/Light Mode, Listenansicht und mehrsprachige Oberfläche (Deutsch/Englisch).
* **Datensicherheit:** Integrierte Werkzeuge zum Exportieren der Bibliothek als JSON oder zur Sicherung der gesamten Datenbank.

---

## 📸 Screenshots

| Detailansicht & klickbare Schauspieler | Listenansicht |
|---|---|
| ![Detailansicht](docs/screenshots/detail.jpg) | ![Listenansicht](docs/screenshots/list.jpg) |

<details>
<summary>Weitere Screenshots: Neuer Eintrag (TMDB Auto-Fill)</summary>

![Neuer Eintrag](docs/screenshots/add.jpg)

</details>

---

## 🛠 Installation

### Option 1: Docker (Empfohlen)

MediaDex läuft als schlankes Alpine-Linux-Docker-Image (`linux/amd64` und `linux/arm64`) mit einem einzigen persistenten Volume `/app/data` und automatischer `SECRET_KEY`-Erzeugung.

**Voraussetzung:** Docker Engine mit Docker Compose v2.

<details>
<summary>Docker noch nicht installiert? (Frischer Debian- / Ubuntu-Server)</summary>

> **Hinweis für Proxmox LXC:** Vor der Docker-Installation im LXC unter *Optionen → Features* das Feature **Nesting** aktivieren.

```bash
apt update && apt install -y curl
curl -fsSL https://get.docker.com | sh
```

</details>

Erstelle eine `compose.yaml` (oder füge den Block direkt in Portainer / Dockge ein):

```yaml
services:
  mediadex:
    image: ghcr.io/xatosyl/mediadex:latest
    container_name: mediadex
    restart: unless-stopped
    ports:
      - "5000:5000"
    volumes:
      - mediadex_data:/app/data
    environment:
      TZ: Europe/Berlin

volumes:
  mediadex_data:
```

Oder direkt im Terminal herunterladen und starten:

```bash
mkdir -p /opt/mediadex && cd /opt/mediadex
curl -O https://raw.githubusercontent.com/xatosyl/MediaDex/main/compose.yaml
docker compose up -d
echo "MediaDex: http://$(hostname -I | awk '{print $1}'):5000"
```

Oder lokal aus dem Quellcode bauen:

```bash
git clone https://github.com/xatosyl/MediaDex.git
cd MediaDex
docker build -t mediadex .
docker run -d --name mediadex --restart unless-stopped -p 5000:5000 -v mediadex_data:/app/data mediadex
```

Danach `http://<server-ip>:5000` im Browser öffnen und das Administrator-Konto anlegen.

#### Verwaltung & Updates

Im MediaDex-Compose-Ordner (z. B. `/opt/mediadex`) ausführen:

```bash
docker compose ps                            # Status & Healthcheck prüfen
docker compose logs -f                       # Live-Logs mitlesen
docker compose restart                       # Container neu starten
docker compose pull && docker compose up -d  # Auf die neueste Version aktualisieren
```

#### Umgebungsvariablen

| Variable | Standard | Beschreibung |
|---|---|---|
| `PORT` | `5000` | HTTP-Port im Container |
| `DATA_DIR` | `/app/data` | Verzeichnis für `mediadex.db`, `covers/`, `backups/` und `.secret_key` |
| `SECRET_KEY` | *(auto)* | Optionaler Sitzungsschlüssel; wird sonst automatisch in `DATA_DIR/.secret_key` gespeichert |
| `TRUST_PROXY` | `0` | Nur hinter einem Reverse-Proxy auf `1` setzen |
| `SESSION_COOKIE_SECURE` | `0` | Bei Auslieferung über HTTPS auf `1` setzen |
| `MAX_UPLOAD_MB` | `10` | Maximale Upload-Größe für Restore in MB |
| `TMDB_POSTER_SIZE` | `w500` | Geladene Poster-Größe von TMDB (`w342`, `w500`, `w780`, `original`) |
| `TZ` | `UTC` | Zeitzone im Container (z. B. `Europe/Berlin`) |

---

### Option 2: Debian / Ubuntu Installer (Bare-Metal / LXC ohne Docker)

MediaDex lässt sich auch direkt auf Debian 12/13 oder Ubuntu 22.04/24.04 über den enthaltenen **All-in-One Installer** installieren (ideal für schlanke LXC-Container ohne Docker).

#### Voraussetzungen
* **Betriebssystem:** Debian 12/13 oder Ubuntu 22.04/24.04 (LXC Container oder VM empfohlen).
* **Rechte:** Root-Zugriff (oder `sudo`).

#### Schnellstart

```bash
apt update && apt install -y git
git clone https://github.com/xatosyl/MediaDex.git
cd MediaDex && ./scripts/installer.sh
```

Mehr ist nicht nötig. Nach Abschluss zeigt der Installer Ihre Zugriffs-URL an
(z. B. `http://192.168.1.100:5000`); dort legen Sie im Browser Ihr Administrator-Konto an.

### Was das Skript erledigt

1. Installiert Python 3, venv, pip und `ca-certificates`.
2. Legt die Verzeichnisstruktur unter `/opt/mediadex` sowie den Dienstbenutzer `mediadex` an.
3. Richtet die virtuelle Python-Umgebung ein und installiert die Abhängigkeiten.
4. Kopiert die Anwendungsdateien.
5. Erzeugt `.env` mit einem zufälligen `SECRET_KEY` und richtet den systemd-Dienst
   für den automatischen Start beim Booten ein.
6. Startet den Dienst und **prüft, ob er tatsächlich antwortet** — schlägt das fehl,
   zeigt der Installer die letzten Logzeilen und bricht mit einem Fehler ab.

### Aktualisieren

Dasselbe Skript noch einmal ausführen. Ein erneuter Lauf ist gefahrlos: Datenbank,
Cover-Bilder und die bestehende `.env` (und damit Ihr `SECRET_KEY` samt aller
Sitzungen) bleiben unangetastet.

### Oberfläche ändern

Das Stylesheet `app/static/css/app.css` erzeugt die Tailwind-CLI aus
`app/styles/app.css`. Es liegt im Repository, ein Server braucht also keinen
Build-Schritt. Nach Änderungen an Templates oder JavaScript neu erzeugen:

```bash
brew install tailwindcss
tailwindcss -i app/styles/app.css -o app/static/css/app.css --minify
```

### Fehlersuche

```bash
systemctl status mediadex          # Läuft der Dienst?
journalctl -u mediadex -f          # Logausgabe mitlesen
```


## ⚙️ Konfiguration

### Erster Start

1. Öffnen Sie Ihren Browser und rufen Sie die angezeigte IP-Adresse auf.
2. Sie werden automatisch zur Setup-Seite geleitet.
3. Erstellen Sie Ihr Administrator-Konto.

### TMDB API Key (Empfohlen)

Um die automatische Erkennung von Covern und Beschreibungen zu nutzen, wird ein kostenloser API-Schlüssel benötigt:
1. Registrieren Sie ein Konto auf TheMovieDB.org.
2. Navigieren Sie zu Einstellungen -> API, um einen Schlüssel zu generieren.
3. Hinterlegen Sie diesen Schlüssel während des Setups oder später in den Kontoeinstellungen von MediaDex.

### Hinter einem Reverse-Proxy (HTTPS)

MediaDex selbst spricht nur HTTP. Für HTTPS stellen Sie einen Reverse-Proxy wie Caddy
oder Nginx Proxy Manager davor und setzen in der `.env`:

```bash
TRUST_PROXY=1            # Client-Adresse vom Proxy übernehmen
SESSION_COOKIE_SECURE=1  # Sitzungs-Cookie nur über HTTPS senden
```

Danach den Dienst neu starten. Ohne Proxy bleibt `TRUST_PROXY=0`: Sonst könnte jeder
Client seine Adresse fälschen und die Login-Sperre umgehen.


## 📂 Systemstruktur

Die Anwendung wird standardmäßig unter /opt/mediadex installiert. Code und Daten sind
sauber getrennt:

```
/opt/mediadex/
├── README.md               # Englische Fassung
├── README-de.md            # Diese Datei
├── LICENSE
├── run.py                  # Einstiegspunkt (startet waitress)
├── config.py               # Konfiguration, liest .env
├── .env                    # SECRET_KEY, Port, Limits (chmod 600)
├── app/
│   ├── __init__.py         # Application Factory
│   ├── models.py           # Datenbankmodelle und Migrationen
│   ├── utils.py            # TMDB, Bilder, Auth-Helfer
│   ├── routes/             # auth, views, api, system
│   ├── templates/          # HTML-Templates
│   ├── languages/          # Sprachdateien (de.json, en.json)
│   ├── styles/             # Quelle des Stylesheets (Tailwind)
│   └── static/             # CSS, JS und Icons
├── data/                   # DATEN-VERZEICHNIS (Ihre Daten)
│   ├── mediadex.db         # Die SQLite-Datenbank
│   ├── covers/             # Heruntergeladene Cover-Bilder
│   └── backups/            # Zwischenablage beim Wiederherstellen
├── scripts/                # Installer
├── docs/                   # CHANGELOG, requirements.txt
└── venv/                   # Virtuelle Python-Umgebung (isoliert)
```

Sichern müssen Sie nur `data/` (Datenbank und Cover) und `.env` (Sitzungsschlüssel).


## 📄 Lizenz

MediaDex steht unter der [Apache-Lizenz 2.0](LICENSE). Copyright © 2025–2026 MediaDex Project (xatosyl).

## Danksagung

Dieses Produkt nutzt die TMDB-API, ist aber weder von TMDB unterstützt noch
zertifiziert. Cover, Beschreibungen und Bewertungen stammen von
[The Movie Database](https://www.themoviedb.org).
