# Changelog

## 1.12.2

### Changed

* **Automatic browser language detection.** New sessions now pick German or English from
  the browser's `Accept-Language` header (falling back to English instead of hardcoding
  German).

## 1.12.1

### Added

* **Alpine Linux Docker image & GHCR workflow.** Added a non-root `alpine:3.21`
  `Dockerfile`, `compose.yaml`, `GET /health` endpoint, automatic persistent
  `SECRET_KEY` storage in `DATA_DIR/.secret_key`, and a GitHub Actions workflow for
  multi-arch (`linux/amd64`, `linux/arm64`) builds.

### Changed

* **Switched license to Apache License 2.0.** Added `NOTICE` and updated license
  documentation.

### Fixed

* **Select dropdown chevron alignment.** Replaced native browser `<select>` arrows with
  a consistent SVG chevron and balanced right padding across pagination, filters, and
  modals.

## 1.12.0

### Added

* **Actor search & clickable cast pills.** Added a `cast` column populated from TMDB
  `append_to_response=credits` (top 15 billed actors, included in JSON export/restore and
  backfilled by the bulk metadata check). The search bar now matches titles and actors
  accent-insensitively, and the detail modal displays cast members as clickable pills that
  filter the library directly.

### Changed

* **Redesigned app icon & favicons.** Replaced the icon set with the new Cinema Stack
  design (`favicon.svg` and PNG sizes) with cache-busted asset URLs across all templates.
* **Refined poster cards & hover effects.** Removed cover zoom on hover, switched card
  lift to a smooth `transform` transition with a neutral border, and stacked Edit/Delete
  card actions vertically on the bottom right (removing the redundant Auto-Fix icon from
  poster cards).
* **Bulk metadata progress card.** Moved the metadata-check progress indicator to a
  clear top-center card below the header with a spinner, live percentage counter, and a
  CSP-compliant progress bar.

### Fixed

* **Sticky card hover/focus after closing modals.** Switched card hover rules from
  `:focus-within` to `:has(:focus-visible)` and restricted focus restoration to
  keyboard-triggered modals so mouse clicks no longer leave cards highlighted after
  closing the detail view.

## 1.11.0

### Changed

* **Modern Cinema Slate UI & UX redesign.** Rebuilt the visual system for dark and light
  modes with cleaner surfaces, unified SVG icons, readable typography, rating badges on
  posters, compact single-row navigation, and aligned login, setup, and error pages.
* **Add modal instead of top accordion.** Adding entries now opens a modal from the
  toolbar (`+ Add`) and saves via AJAX without a page reload, keeping search and the
  library immediately in focus.
* **Toast notifications & confirmation dialog.** Replaced all native browser `alert()`
  and `confirm()` popups with styled toasts and a unified confirmation modal.
* **Direct actions in the detail modal.** Edit, Auto-Fix, and Delete are now directly
  accessible from the detail view, allowing touch devices to keep posters unobstructed.
* **Active filter chips & rating sort.** Active filters appear as removable chips with a
  count badge on the Filter button; navbar movie/series counters double as quick filters;
  rating sorting is now available in both grid and list views; bulk metadata checks moved
  into the Settings menu.
* **List view layout overhaul.** Single-line sortable headers, proportional column
  widths, horizontal quality pills, and right-aligned actions eliminate multi-line column
  wrapping.
* **Accessibility improvements.** Linked form labels (`for`/`id`), restored visible
  `:focus-visible` outlines, keyboard-accessible cards and TMDB results, ARIA dialog/live
  attributes, and `prefers-reduced-motion` support.

### Performance

* **Smooth 120Hz scrolling.** Removed `background-attachment: fixed`, legacy
  `mask-image` card hacks, and per-card `backdrop-filter` layers; added
  `content-visibility: auto` and `decoding="async"` on covers.
* **Active-view-only rendering & leaner API payload.** Only the active view (grid or
  list) is rendered to the DOM, `/api/library_search` omits unused duplicate language
  fields, and `/` counts movies/series in a single `GROUP BY` query.
* **SQLite WAL mode & HTTP keep-alive.** Enabled `journal_mode=WAL`,
  `synchronous=NORMAL`, and `busy_timeout=5000` (with WAL-safe database restore), plus
  per-thread `requests.Session` connection pooling for TMDB and cover downloads.
* **Code cleanup.** Merged `/api/search` into `/api/search_tmdb`, deduplicated template
  options and tag lists via Jinja macros, encapsulated frontend JS in IIFEs, and removed
  unused i18n keys.

### Fixed

* **Manual add & live search.** TMDB live search now passes `tmdb_id` so bilingual titles,
  release dates, trailers, and duplicate detection work immediately; manual titles save
  without selecting a TMDB hit, while blank titles are rejected.
* **Bulk edit format handling.** Mixed selections now display a dedicated "Multiple
  values" option instead of pre-selecting HDD, allowing mixed items to be switched to HDD.
* **Audio & HDR filters.** Manual tag values (`HDR`, `DTS-5.1`, `DTS:X`, `EAC3-5.1`) now
  match the HDR and audio filters alongside MediaScan strings without false positives.
* **UI & i18n fixes.** Navbar counts update live after AJAX changes, the account modal
  scrolls on small viewports, detail/backup/account close buttons remain visible in light
  mode, and remaining hardcoded English auth validation messages are localized.

## 1.10.1

### Fixed

* **Pages left open no longer fail.** CSRF tokens now stay valid for the whole session
  instead of Flask-WTF's one-hour default, so saving, testing the TMDB key or deleting
  works without reloading first. Tokens remain bound to the session.

## 1.10.0

### Added

* **HDR and audio filters.** HDR offers any format, Dolby Vision, HDR10 and HDR10+;
  audio offers Dolby Atmos, DTS, Dolby Digital Plus and Dolby Digital. Both match whole
  parts of the quality string MediaScan writes, so Dolby Digital does not also list
  Dolby Digital Plus.
* **Duplicates.** "Duplicates only" lists TMDB entries stored more than once, sorted so
  the copies sit next to each other.
* **Entries per storage location.** The storage filter shows the count next to each
  location.
* **Storage suggestions in the forms.** Add, edit and bulk edit offer the locations in
  use, which keeps "MediaVault 1" and "MediaVault 01" from drifting apart.
* **Filters survive a reload.** Filters, sort and page are kept in the address bar and,
  per tab, in sessionStorage, so reloading, bookmarking or returning from a form brings
  the same view back. Restored filters open the filter panel.

### Changed

* **Covers live in `data/covers`.** `data/` now holds everything worth backing up. The
  covers are moved from `app/static/covers` on the first start and served from
  `/covers/<name>` with a one-year cache. Stored references keep the `covers/<name>`
  form, so JSON exports and imports are unaffected.
* **Passwords need at least 8 characters** for new accounts and password changes.
  Existing passwords keep working.

### Security

* **Proxy headers are trusted only with `TRUST_PROXY=1`.** `X-Forwarded-*` was always
  honoured, so without a proxy any client could send its own `X-Forwarded-For`, pose
  as a new address on every attempt and get around the login lockout. Set
  `TRUST_PROXY=1` when MediaDex runs behind a reverse proxy; the README describes it.

### Documentation

* README: current Debian and Ubuntu releases, a reverse proxy section, the new data
  layout, and headings that render again.

## 1.9.1

### Changed

* **The stylesheet is built ahead of time instead of in the browser.** The pages loaded
  the Tailwind Play CDN script, 413 KB that compiled the CSS on every page load and
  again after every re-render of the library. `app/static/css/app.css` (57 KB) is now
  generated from `app/styles/app.css` with the Tailwind CLI and shipped with the code,
  so a server needs no build step and no download. `scripts/assets.py` and the
  installer's asset phase are gone.

  The move from Tailwind 3.4 to 4.3 keeps the look: the v3 palette, class-based dark
  mode, hover on touch devices and the v3 defaults for border colour, placeholder and
  button cursor are restored, and the utilities v4 renamed were updated (`shadow-sm`,
  `rounded`, `backdrop-blur-sm`, `outline-none`, `flex-grow`, `bg-gradient-to-*`).
  The inline `<style>` blocks moved into the stylesheet.
* **Static files are fingerprinted and cached.** CSS and JavaScript are referenced with
  a hash of their content (`app.css?v=…`) and served with a one-year cache lifetime, so
  a browser fetches them once per release instead of revalidating on every page.

### Security

* **`style-src 'self'`.** With no inline styles left, the Content Security Policy no
  longer allows `'unsafe-inline'` for styles. The stored view mode is applied through
  a class on `<html>` instead of an injected `<style>` element.

## 1.9.0

### Added

* **Filter by storage location.** The filter panel gains a storage selector next to
  the medium. It lists the locations actually in use, sorted naturally so
  `MediaVault 2` comes before `MediaVault 10`, and is sent along with every search:
  edits and MediaScan imports change the set without a page reload, and the list
  follows. A selected location that disappears falls back to all. The column is
  indexed like type and medium; the index is created on the next start.

### Security

* **Cover downloads check each redirect before following it.** requests followed a
  redirect on its own, so a cover URL redirecting to an internal address was fetched
  before the final URL was checked. Redirects are now followed manually, at most
  three, and every target passes the same check as the original URL.
* **The TMDB API key no longer reaches the log.** TMDB requests carry the key in their
  URL, and requests repeats that URL in its exception text. Failed TMDB calls now log
  only the exception type.

### Changed

* Lookups by primary key use the SQLAlchemy 2 form (`db.session.get`,
  `db.get_or_404`) instead of the legacy `Query.get()`.

## 1.8.3

Requires MediaScan 0.9.6 or later to write the same notation. Older values keep
working: `1-2` still reads as seasons 1 and 2, so no migration is needed.

### Changed

* **A season value is now a list, not a span.** Until 1.8.2 only the lowest and highest
  season were kept, so a collection holding seasons 1, 2 and 5 was stored as `1-5` —
  claiming two seasons that are not there. In a catalogue whose purpose is recording
  what one owns, that is the wrong trade.

  Gaps are preserved and written compactly: `1-2, 5`. Contiguous runs stay ranges, so
  the common case is unchanged and existing entries keep their appearance. Closing a gap
  later collapses the notation again — importing seasons 3 and 4 into `1-2, 5` yields
  `1-5`.

  Values are normalized wherever they are written, including the add and edit forms, so
  `5, 1, 2` becomes `1-2, 5`. A value carrying no season number at all, such as a
  `Specials` label typed into the form, is kept verbatim.

## 1.8.2

### Fixed

* **A partial scan overwrote the stored season range.** `/api/import_batch` replaced
  `season` with whatever the scan reported. MediaScan aggregates only the entries of the
  current run, so scanning season 3 of a series held as `1-2` left the entry reading `3`
  — the earlier seasons silently disappeared from the library.

  The stored range is now widened to span both values, so the same run yields `1-3`.
  Ranges only grow through an import; correcting one downwards is done through the edit
  form, which still sets the value absolutely.

  Note that the range remains a span between its lowest and highest season, as it has
  always been. Importing season 5 into an entry holding `1-2` yields `1-5`, not
  `1-2, 5`.

## 1.8.1

Storage release. No schema change, no manual migration steps.

### Changed

* **Covers imported from MediaScan were stored at full resolution.** MediaScan sends
  its `cover_url` as `https://image.tmdb.org/t/p/original/…`, which MediaScan needs for
  the poster it writes next to a series folder, and MediaDex downloaded that URL
  verbatim. An `original` poster is roughly 2000 px wide and weighs 260 KB to over a
  megabyte, while entries added through the web interface used `w500` at about 75 KB.
  Covers are never displayed wider than 256 px, so the larger files consumed three to
  ten times the disk space without any visible difference.

  `download_and_save_image()` now rewrites every `image.tmdb.org` URL to the configured
  poster size before downloading, so the size no longer depends on which client supplied
  the URL. The size is set through `TMDB_POSTER_SIZE` (default `w500`); unknown values
  fall back to the default. Only URLs on that exact host are rewritten — look-alike
  hostnames are left untouched and still face the usual SSRF checks.

  Covers already on disk are kept as they are and are not downloaded again.

## 1.8.0

Bugfix and hardening release. No schema change, no manual migration steps — existing
databases keep working unchanged.

> **A one-time sign-in is required after updating.** Sessions are now bound to the
> password hash, and cookies issued by 1.7.x do not carry that binding.

### Fixed

* **The installer produced a non-functional app.** `app/static/js/app.js`, the favicons
  and `manifest.json` appeared in neither the verification nor the copy list. Since the
  library is rendered entirely client-side, a fresh installation stayed empty. Both
  lists are now one.
* **The selected TMDB match was discarded when adding an entry.** The server searched by
  title again instead of using the id supplied by the frontend, so remakes regularly
  ended up as the wrong film.
* **The `year` parameter was never evaluated.** It was passed at three call sites and
  ignored in the function body; a year filter only took effect through `(YYYY)` in the
  search term.
* **The German and English searches could merge two different films.** Both result lists
  rank independently, and the top hit of each was combined unchecked. The English fields
  now always come from the same TMDB entry.
* **The add form and the edit modal shared the CSS class `edit-tag`.** Each form toggled
  the other one's quality tags; inside the modal the entry's tags stayed invisible and
  could be duplicated on save.
* **Multi-selection hit unrelated entries.** Checkboxes were matched by substring via
  `[onchange*="<id>"]`, so ticking entry 1 also ticked 11, 12 and 100.
* **XSS in the TMDB search dropdown.** Title and original title went into `innerHTML`
  unescaped.
* **Path traversal when deleting covers.** An imported `cover_url` such as
  `covers/../../config.py` caused `os.remove` on an arbitrary file when the entry was
  deleted.
* **Backups and exports filled the disk.** Every download wrote a copy into
  `data/backups/` and nothing ever pruned them.
* **Orphaned cover files.** Replacing or clearing a cover left the previous file behind
  in `static/covers/` permanently.
* **Server errors on missing fields.** A login without a password field, a missing
  `Settings` row, a non-numeric `tmdb_id` and empty JSON bodies all raised 500s.
* **Invalid placeholder colour** (`#1Y293b`) — missing covers rendered black instead of
  slate.

### Security

* **Strict `Content-Security-Policy`** with `script-src 'self'`: there is no inline
  JavaScript left, so injected markup cannot execute. Remote scripts, `eval`, framing,
  and form posts or `<base>` to foreign targets are blocked as well. This required
  replacing 88 inline handlers with `data-action` attributes and a central dispatcher,
  and moving all inline `<script>` into `theme-init.js` and `auth.js`; translations and
  routes arrive as a JSON data block instead of a script. `style-src` still needs
  `'unsafe-inline'` because the Tailwind CDN build creates its `<style>` element at
  runtime.
* Sessions are bound to the password hash, so changing the password invalidates every
  other cookie. Sessions also expire after `SESSION_LIFETIME_DAYS` (default 14) of
  inactivity.
* The import token is compared in constant time (`secrets.compare_digest`).
* The failed-login tracker prunes expired entries and is capped; it previously grew
  without bound.
* Cover references from JSON and MediaScan imports are filtered: only http(s) URLs and
  `covers/<file>` survive.

### Language switching

The contents of `title` and `description` used to depend on the language that happened
to be active while adding or editing. Those columns are language-neutral now and serve
only as a last-resort fallback:

* For TMDB entries `title` holds the **original title**, otherwise the user's input, and
  it is never overwritten from the active language again.
* Display always follows `title_<language>` → other language → neutral column. An entry
  with only one translation therefore shows up in the language that exists rather than
  as a raw value.
* **Trailers** are ranked by language first and only then by type: in German mode a
  German teaser beats an English trailer.
* Manual editing writes only the language being edited and fills the other one only when
  it is still empty — an existing translation is no longer replaced by text typed in the
  other language.
* The MediaScan import always wrote German into the neutral column via `get_locale()`,
  even though it is token-authenticated and runs without a session.

### Search and sorting

* Searching covers **all** title columns: a film added in German stays findable by its
  German title while the interface is in English.
* A new SQL function `md_norm()` folds case and strips diacritics: "arzte" finds
  "Die Ärzte", "amelie" finds "Amélie", and ß and ss are treated alike. SQLite's `LIKE`
  can only do this for ASCII.
* Sorting uses the title actually displayed and is normalised the same way, so
  "Die Ärzte" now precedes "Die fabelhafte …" instead of trailing "Z".
* Duplicate detection on import compares against all three title columns.

### Changed

* **`/fix_metadata_bulk` runs in batches** (`METADATA_BATCH_SIZE`, default 25) with
  progress shown in the frontend. Previously the entire library was processed in a single
  request with up to two TMDB lookups per entry, which ran into gateway timeouts on
  larger collections.
* Entries with a known `tmdb_id` are resolved through that id instead of being searched
  by title again.
* The library query aborts a request that is still running (`AbortController`), so a
  slower earlier response cannot overwrite a newer result set while typing.
* The list/grid view reacts to resizing, and the stored preference is no longer
  overwritten by the forced mobile view.
* **Production server:** `run.py` starts `waitress` when available instead of the
  Werkzeug development server. Without `waitress` the previous behaviour remains, with a
  warning.
* The database download uses the SQLite backup API instead of `shutil.copy2`, so a
  concurrent write can no longer produce a torn snapshot.
* Rendered markup contains no inline handlers; cards, rows, buttons, pagination and
  sorting all run through event delegation.
* `release_date` is stored when adding an entry (it was fetched and discarded before).
* The setup check is cached — it previously issued a SELECT on every single request.

### Usability and accessibility

* **Touch devices:** the selection checkbox and a card's action buttons were reachable
  only via `:hover`, while mobile forces the grid view — editing, deleting and multi
  selection therefore did not work there at all. Under `@media (hover: none)` both are
  now permanently visible.
* Keyboard focus is made visible through `:focus-visible`.
* Sort headers are reachable with Tab and respond to Enter and Space; the active
  direction is exposed in `aria-sort`.
* Modals are `role="dialog"`, set `aria-modal`/`aria-hidden`, move focus inside on
  opening, keep Tab within the dialog and return focus to the triggering element on
  closing.
* Every icon-only button has an accessible name (20 `aria-label`).
* Covers in the grid and the list carry `alt=""` — the title sits right next to them, so
  repeating it would only be noise for screen readers. The cover in the detail view does
  get the title as its description.
* `toggleModal` decides on the actual state rather than the `hidden` class, which is only
  applied once the animation ends; reopening within 300 ms of closing was swallowed
  before.

### Offline operation

The goal: whatever has been fetched from TMDB once keeps working without TMDB. That held
for titles and descriptions, but not for covers and trailers.

* **Covers from the MediaScan import are downloaded** instead of stored as TMDB URLs. A
  cover that is already present locally is not fetched again on a repeated push.
* **Trailers are cached in the database** (`trailer_de`, `trailer_en`). Every opening of
  the detail view used to query TMDB anew, and without TMDB there was no trailer at all.
  A single request now yields both languages; an empty value records "checked, no trailer
  available" so that nothing is asked repeatedly.
* Missing trailers count as gaps that "fix all metadata" closes, so one pass makes an
  existing library fit for offline use.

### MediaScan interoperation

* **The `tmdb_id` supplied by the client is no longer discarded.** If even one of the
  four bilingual fields was missing — the German overview, for instance, which TMDB often
  does not have — MediaDex searched by title again and adopted that hit along with its
  foreign id. The film confirmed in MediaScan was silently replaced by a different one.
  The client is now authoritative; missing fields are filled in through the id it sent.
* **Season ranges follow a repeated scan.** When further seasons were added, MediaScan
  reported "1-5" while MediaDex kept "1" — the field was never written on update.

### `str(None)` in the JSON import

* A `null` value for `year` became the literal text `"None"` on JSON import, because
  `dict.get(key, default)` returns `None` when the key exists. Since the export writes
  `null`, a single export-import cycle was enough to create such entries. The frontend
  filtered them out again in five places.
* The import now normalises `null` to an empty string, the migration cleans up existing
  `year`/`season` fields, and the special cases in the frontend are gone. An entry
  genuinely named "None" is no longer hidden by mistake.

### License

* MediaDex is now released under the **MIT License** (`LICENSE`).
* Both READMEs carry the attribution required by the TMDB API terms.

### Housekeeping

Readability only, no behavioural change — covered by 236 tests.

* The three identical dropdown functions and their triple outside-click handler share one
  implementation.
* `check_db_schema` collapses the repeated `ALTER TABLE` and `CREATE INDEX` blocks into
  tables (−40 %). The migration path is now tested for the first time.
* `escapeAttr` builds on `escapeHtml` instead of repeating its replacements.
* Densely packed one-liners in `app.js` were formatted normally, and the dead variable
  `currentLang` plus seven unused imports were removed.
* Comments describing development history rather than logic were removed or reduced to
  the constraint they actually document.
* Consistent indentation, no trailing whitespace, at most two consecutive blank lines,
  exactly one newline at end of file.

### Installation

The installer targets a fresh Debian or Ubuntu system and can safely be run again to
upgrade an existing installation.

* **`PYTHONUNBUFFERED=1`** in the systemd unit. Without it Python block-buffers its output
  as soon as it is not a terminal, so the startup message and the `AUDIT` lines reached
  the journal only after 8 KB and were lost entirely on a crash.
* **Final verification:** `systemctl restart` reports success as soon as the process was
  spawned, not when the application is up. The installer now queries the port and, on
  failure, prints the last log lines instead of reporting "INSTALLATION COMPLETE".
* **An existing `.env` is preserved.** Every run previously generated a new `SECRET_KEY`
  and thereby invalidated all sessions.
* `set -euo pipefail` with an error trap: aborts now name the line and the command.
  Missing source files, a missing `apt-get` or a failed `pip install` produce an
  explanatory message instead of a cryptic exit.
* `apt upgrade` is gone — upgrading unrelated packages is not the installer's business
  and takes a very long time on fresh containers. `ca-certificates` is installed instead,
  since its absence in minimal images makes every HTTPS download fail with a misleading
  SSL error.
* Tailwind is fetched up to three times; if it fails, the installer names the command to
  retry.
* Additional hardening of the unit: `NoNewPrivileges`, `PrivateTmp`, `ProtectSystem=full`,
  `ProtectHome`.
* Both READMEs described a quickstart that could not work (downloading a single
  `installer.sh`) and a directory layout from an earlier version. Both are corrected.

### Known limitations

* The SSRF check resolves DNS twice (verification and fetch) and is therefore
  theoretically open to DNS rebinding. Redirects are re-checked afterwards.
* `style-src` still requires `'unsafe-inline'` (Tailwind CDN build).
