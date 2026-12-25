# MediaDex
### Your Personal Media Library & Catalog Manager

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/xatosyl/MediaDex?color=2563eb)](https://github.com/xatosyl/MediaDex/releases)
[![Docker](https://img.shields.io/badge/docker-amd64%20%7C%20arm64-0ea5e9.svg)](https://github.com/xatosyl/MediaDex/pkgs/container/mediadex)

**MediaDex** is not a streaming server — it is a fast, lightweight, offline-first catalog (slim Alpine Docker image, SQLite, zero bloat) built specifically to keep track of movies and series stored across **external hard drives, Blu-rays, DVDs, and offline archives**.

Covers, plots, cast, ratings, and trailers are fetched automatically via TMDB and stored locally, so your library stays fast and browsable even when your drives are unplugged.

*[Deutsche Fassung](README-de.md)*

![MediaDex Library Grid View](docs/screenshots/grid.jpg)

---

## 🚀 Features

* **Offline-First Architecture:** No permanent internet connection required after setup (assets & database are local).
* **Comprehensive Media Management:** Catalog movies and series across different storage locations (e.g., "HDD 01", "Shelf B", "Archive").
* **Automatic Metadata:** Automatically fetches covers, plot summaries, cast, ratings, trailers, and release years via "The Movie Database" (TMDB) API.
* **Visual Library:** A modern grid view with lazy loading, quality tags (4K, HDR, Dolby Atmos), title & actor search, and clickable cast pills in the detail view.
* **Filters:** By type, medium, storage location (with the number of entries), quality, HDR, audio and year, plus a
  view of titles stored more than once. Filters stay in the address bar, so reloads and bookmarks keep the view.
* **User Friendly:** Support for Dark/Light Mode, List View, and a multi-language interface (English/German).
* **Data Safety:** Integrated tools to export the library as JSON or backup the entire database.

---

## 📸 Screenshots

| Detail View & Clickable Cast | List View |
|---|---|
| ![Detail View](docs/screenshots/detail.jpg) | ![List View](docs/screenshots/list.jpg) |

<details>
<summary>More screenshots: Add Entry Modal (TMDB Auto-Fill)</summary>

![Add Entry Modal](docs/screenshots/add.jpg)

</details>

---

## 🛠 Installation

### Option 1: Docker (Recommended)

MediaDex ships as a lightweight Alpine Linux Docker image (`linux/amd64` and `linux/arm64`) with a single persistent `/app/data` volume and automatic `SECRET_KEY` generation.

**Requirements:** Docker Engine with Docker Compose v2.

<details>
<summary>First time setting up Docker on a fresh Debian / Ubuntu server?</summary>

> **Proxmox LXC note:** Enable **Nesting** under *Options → Features* before installing Docker inside an LXC container.

```bash
apt update && apt install -y curl
curl -fsSL https://get.docker.com | sh
```

</details>

Create a `compose.yaml` (or paste it directly into Portainer / Dockge):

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

Or download `compose.yaml` and start MediaDex from the terminal:

```bash
mkdir -p /opt/mediadex && cd /opt/mediadex
curl -O https://raw.githubusercontent.com/xatosyl/MediaDex/main/compose.yaml
docker compose up -d
echo "MediaDex: http://$(hostname -I | awk '{print $1}'):5000"
```

Or build the image locally from source:

```bash
git clone https://github.com/xatosyl/MediaDex.git
cd MediaDex
docker build -t mediadex .
docker run -d --name mediadex --restart unless-stopped -p 5000:5000 -v mediadex_data:/app/data mediadex
```

Open `http://<your-server>:5000` in your browser to create your administrator account.

#### Managing & Updating

Run these commands inside your MediaDex compose directory (e.g. `/opt/mediadex`):

```bash
docker compose ps                            # Status & health check
docker compose logs -f                       # Follow container logs
docker compose restart                       # Restart container
docker compose pull && docker compose up -d  # Update to the latest version
```

#### Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `5000` | HTTP port inside the container |
| `DATA_DIR` | `/app/data` | Directory for `mediadex.db`, `covers/`, `backups/`, and `.secret_key` |
| `SECRET_KEY` | *(auto)* | Optional Flask session key; auto-generated and persisted in `DATA_DIR/.secret_key` if omitted |
| `TRUST_PROXY` | `0` | Set to `1` only when running behind a reverse proxy |
| `SESSION_COOKIE_SECURE` | `0` | Set to `1` when served over HTTPS |
| `MAX_UPLOAD_MB` | `10` | Maximum backup/restore upload size in MB |
| `TMDB_POSTER_SIZE` | `w500` | Poster size downloaded from TMDB (`w342`, `w500`, `w780`, `original`) |
| `TZ` | `UTC` | Container timezone (e.g. `Europe/Berlin`) |

---

### Option 2: Debian / Ubuntu Installer (Bare-Metal / LXC without Docker)

MediaDex can also be installed directly on Debian 12/13 or Ubuntu 22.04/24.04 using the included **All-in-One Installer** (ideal for lightweight LXC containers without Docker).

#### Prerequisites
* **Operating System:** Debian 12/13 or Ubuntu 22.04/24.04 (LXC Container or VM recommended).
* **Permissions:** Root access (or `sudo`).

#### Quickstart

```bash
apt update && apt install -y git
git clone https://github.com/xatosyl/MediaDex.git
cd MediaDex && ./scripts/installer.sh
```

That is all. When it finishes, the installer prints your access URL
(e.g. `http://192.168.1.100:5000`) where you create your administrator account.

### What the script does

1. Installs Python 3, venv, pip and `ca-certificates`.
2. Creates the directory structure at `/opt/mediadex` and the `mediadex` service user.
3. Sets up the virtual environment and installs the dependencies.
4. Copies the application files.
5. Writes `.env` with a random `SECRET_KEY` and configures the systemd service
   for automatic startup on boot.
6. Starts the service and **verifies that it actually responds** — if it does not,
   the installer prints the last log lines and exits with an error.

### Upgrading

Run the same script again. Re-running is safe: the database, the cover images and an
existing `.env` (and with it your `SECRET_KEY` and all sessions) are left untouched.

### Changing the interface

The stylesheet `app/static/css/app.css` is generated from `app/styles/app.css` by the
Tailwind CLI and is part of the repository, so a server needs no build step. After
changing templates or JavaScript, rebuild it:

```bash
brew install tailwindcss
tailwindcss -i app/styles/app.css -o app/static/css/app.css --minify
```

### Troubleshooting

```bash
systemctl status mediadex          # Is the service running?
journalctl -u mediadex -f          # Follow the log output
```


## ⚙️ Configuration

### First Start

1. Open your browser and navigate to the displayed IP address.
2. You will be automatically redirected to the Setup Page.
3. Create your Administrator Account.

### TMDB API Key (Recommended)

To use automatic detection of covers and descriptions, a free API key is required:
1. Register an account at TheMovieDB.org.
2. Navigate to Settings -> API to generate a key.
3. Enter this key during setup or later in the MediaDex account settings.

### Behind a reverse proxy (HTTPS)

MediaDex itself speaks plain HTTP. To reach it over HTTPS, put a reverse proxy such as
Caddy or Nginx Proxy Manager in front of it and set in `.env`:

```bash
TRUST_PROXY=1            # use the client address the proxy reports
SESSION_COOKIE_SECURE=1  # send the session cookie over HTTPS only
```

Then restart the service. Leave `TRUST_PROXY=0` without a proxy: otherwise any client
could forge its address and get around the login lockout.


## 📂 System Structure

The application is installed by default at /opt/mediadex. We follow a clean separation of code and data:
```
/opt/mediadex/
├── README.md               # This file (German: README-de.md)
├── LICENSE
├── run.py                  # Entry point (starts waitress)
├── config.py               # Configuration, reads .env
├── .env                    # SECRET_KEY, port, limits (chmod 600)
├── app/
│   ├── __init__.py         # Application factory
│   ├── models.py           # Database models and migrations
│   ├── utils.py            # TMDB, images, auth helpers
│   ├── routes/             # auth, views, api, system
│   ├── templates/          # HTML templates
│   ├── languages/          # Language files (de.json, en.json)
│   ├── styles/             # Stylesheet source (Tailwind)
│   └── static/             # CSS, JS and icons
├── data/                   # DATA DIRECTORY (your data)
│   ├── mediadex.db         # The SQLite database
│   ├── covers/             # Downloaded cover images
│   └── backups/            # Scratch space used during restore
├── scripts/                # Installer
├── docs/                   # CHANGELOG, requirements.txt
└── venv/                   # Virtual Python environment (isolated)
```

Only `data/` (database and covers) and `.env` (session key) need to be backed up.


## 📄 License

MediaDex is released under the [Apache License 2.0](LICENSE). Copyright © 2025–2026 MediaDex Project.

## Acknowledgement

This product uses the TMDB API but is not endorsed or certified by TMDB. Covers,
descriptions and ratings are provided by
[The Movie Database](https://www.themoviedb.org).
