import os
import json
import datetime
import hashlib
import secrets
import threading
import requests
import uuid
import urllib.parse
import ipaddress
import socket
import re
import unicodedata
from functools import wraps
from flask import request, session, redirect, url_for, flash, current_app, has_request_context

_lang_cache = {}
_thread_local = threading.local()


def _http_session():
    """Per-thread requests.Session for TCP/TLS keep-alive across TMDB/image calls."""
    sess = getattr(_thread_local, 'http_session', None)
    if sess is None:
        sess = requests.Session()
        sess.headers.update({'User-Agent': _user_agent()})
        _thread_local.http_session = sess
    return sess


def get_locale():
    if 'lang' not in session:
        detected = request.accept_languages.best_match(['de', 'en']) if has_request_context() else None
        session['lang'] = detected or 'en'
    return session['lang']


def load_language(lang_code):
    if lang_code in _lang_cache:
        return _lang_cache[lang_code]
    file_path = os.path.join(os.path.dirname(__file__), 'languages', f'{lang_code}.json')
    try:
        with open(file_path, 'r', encoding='utf-8') as f:
            data = json.load(f)
            _lang_cache[lang_code] = data
            return data
    except FileNotFoundError:
        if lang_code != 'en':
            return load_language('en')
        return {}


def get_text(key):
    return load_language(get_locale()).get(key, key)


MIN_PASSWORD_LENGTH = 8


def session_fingerprint(password_hash):
    """Short digest stored in the session cookie to invalidate old cookies on password change."""
    return hashlib.sha256((password_hash or '').encode('utf-8')).hexdigest()[:32]


def _session_matches_user():
    from app import db
    from app.models import User
    user = db.session.get(User, session.get('user_id'))
    if not user:
        return False
    return secrets.compare_digest(
        str(session.get('pw_fp', '')).encode('utf-8'),
        session_fingerprint(user.password).encode('utf-8'),
    )


def login_required(f):
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if 'user_id' not in session or not _session_matches_user():
            session.clear()
            flash(get_text('msg_login_required'), "info")
            return redirect(url_for('auth.login'))
        return f(*args, **kwargs)
    return decorated_function


# Failed-login tracker keyed by "IP|username", capped to prevent unbounded growth.
_login_attempts = {}
_LOGIN_ENTRY_TTL = 3600
_LOGIN_ATTEMPTS_MAX = 2048


def _prune_login_attempts(now):
    for key, entry in list(_login_attempts.items()):
        if entry.get('locked_until', 0) <= now and entry.get('last_seen', 0) + _LOGIN_ENTRY_TTL <= now:
            _login_attempts.pop(key, None)

    excess = len(_login_attempts) - _LOGIN_ATTEMPTS_MAX
    if excess <= 0:
        return

    # Evict unlocked entries first so flooding cannot displace an active lockout.
    ranked = sorted(
        _login_attempts.items(),
        key=lambda kv: (kv[1].get('locked_until', 0) > now, kv[1].get('last_seen', 0)),
    )
    for key, _ in ranked[:excess]:
        _login_attempts.pop(key, None)


def _login_rate_limit_key():
    client_ip = (request.remote_addr or '').strip()
    username = (request.form.get('username') or '').strip().lower()
    return f"{client_ip}|{username}"


def _is_login_locked(key, now):
    entry = _login_attempts.get(key)
    return bool(entry and entry.get('locked_until', 0) > now)


def _record_login_failure(key, now):
    _prune_login_attempts(now)

    entry = _login_attempts.get(key)
    if not entry:
        entry = {'count': 0, 'locked_until': 0, 'lock_stage': 0}
        _login_attempts[key] = entry
    entry['last_seen'] = now

    if entry.get('locked_until', 0) > now:
        return

    entry['count'] += 1
    if entry['count'] >= current_app.config['LOGIN_MAX_ATTEMPTS']:
        entry['count'] = 0
        if entry.get('lock_stage', 0) == 0:
            entry['lock_stage'] = 1
            entry['locked_until'] = now + current_app.config['LOGIN_LOCK_SECONDS_STAGE1']
        else:
            entry['lock_stage'] = 2
            entry['locked_until'] = now + current_app.config['LOGIN_LOCK_SECONDS_STAGE2']


def _clear_login_failures(key):
    _login_attempts.pop(key, None)


def _is_private_or_local_host(hostname):
    if not hostname:
        return True

    host = hostname.strip().lower()
    if host in {'localhost', 'localhost.localdomain'}:
        return True

    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        return True

    for info in infos:
        try:
            ip_obj = ipaddress.ip_address(info[4][0])
        except ValueError:
            return True

        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            return True

    return False


def _is_allowed_external_image_url(raw_url):
    try:
        parsed = urllib.parse.urlparse((raw_url or '').strip())
    except Exception:
        return False
    return parsed.scheme in {'http', 'https'} and not _is_private_or_local_host(parsed.hostname)


def _log_error(context, error):
    # TMDB callers pass only the exception class so API keys in URLs never reach logs.
    print(f"ERROR [{context}]: {error}")


def _audit_log(event, **fields):
    try:
        payload = {
            'ts': datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace('+00:00', 'Z'),
            'event': event,
            'ip': request.remote_addr or '-',
            'path': request.path,
            'user_id': session.get('user_id')
        }
        payload.update(fields)
        print("AUDIT " + json.dumps(payload, ensure_ascii=True, sort_keys=True))
    except Exception as e:
        _log_error('audit_log', e)


def _user_agent():
    return f"Mozilla/5.0 (compatible; MediaDex/{current_app.config.get('APP_VERSION', '')})"


def cover_disk_path(cover_url):
    """Resolve a local 'covers/<name>' reference inside COVERS_FOLDER, blocking traversal."""
    if not cover_url or not str(cover_url).startswith('covers/'):
        return None

    base = os.path.realpath(current_app.config['COVERS_FOLDER'])
    target = os.path.realpath(os.path.join(base, str(cover_url)[len('covers/'):]))
    if not target.startswith(base + os.sep):
        return None
    return target


def cover_src(cover_url):
    if not cover_url:
        return ''
    if cover_url.startswith(('http://', 'https://')):
        return cover_url
    return url_for('cover', filename=cover_url[len('covers/'):]) if cover_url.startswith('covers/') else ''


def delete_cover_file(cover_url):
    path = cover_disk_path(cover_url)
    if not path or not os.path.exists(path):
        return False
    try:
        os.remove(path)
        return True
    except OSError as e:
        _log_error('delete_cover_file', e)
        return False


def parse_season_set(value):
    seasons = set()
    for part in re.split(r'[,;]', str(value or '')):
        numbers = [int(n) for n in re.findall(r'\d+', part)]
        if len(numbers) > 1:
            seasons.update(range(min(numbers), max(numbers) + 1))
        elif numbers:
            seasons.add(numbers[0])
    return seasons


def format_season_set(seasons):
    ordered = sorted(seasons)
    if not ordered:
        return ''

    groups = [[ordered[0], ordered[0]]]
    for number in ordered[1:]:
        if number == groups[-1][1] + 1:
            groups[-1][1] = number
        else:
            groups.append([number, number])

    return ', '.join(str(low) if low == high else f'{low}-{high}' for low, high in groups)


def normalize_season_value(value):
    """Format numeric seasons as compact ranges while preserving non-numeric labels (e.g. 'Specials')."""
    seasons = parse_season_set(value)
    return format_season_set(seasons) if seasons else str(value or '').strip()


def merge_season_ranges(stored, reported):
    """Union stored and newly scanned seasons so partial scans never drop existing seasons."""
    combined = parse_season_set(stored) | parse_season_set(reported)
    if not combined:
        return normalize_season_value(stored) or normalize_season_value(reported)
    return format_season_set(combined)


def sanitize_cover_ref(value):
    raw = str(value or '').strip()
    if raw.startswith(('http://', 'https://')):
        return raw
    if raw.startswith('covers/'):
        name = raw[len('covers/'):]
        if name and name not in {'.', '..'} and name == os.path.basename(name):
            return f'covers/{name}'
    return ''


TMDB_IMAGE_PREFIX = 'https://image.tmdb.org/t/p/'


def normalize_tmdb_image_url(img_url):
    """Rewrite TMDB image URLs to the configured poster size."""
    if not img_url.startswith(TMDB_IMAGE_PREFIX):
        return img_url

    size, sep, path = img_url[len(TMDB_IMAGE_PREFIX):].partition('/')
    if not size or not sep or not path:
        return img_url

    return f"{TMDB_IMAGE_PREFIX}{current_app.config['TMDB_POSTER_SIZE']}/{path}"


_MAX_IMAGE_REDIRECTS = 3


def _open_image_url(img_url):
    """Follow at most 3 redirects manually, validating every target against SSRF rules."""
    url = img_url
    sess = _http_session()
    for _ in range(_MAX_IMAGE_REDIRECTS + 1):
        if not _is_allowed_external_image_url(url):
            return None
        response = sess.get(url, timeout=10, stream=True, allow_redirects=False)
        if not response.is_redirect:
            return response
        url = urllib.parse.urljoin(url, response.headers.get('Location', ''))
        response.close()
    return None


def download_and_save_image(img_url):
    if not img_url or "static/covers/" in img_url or img_url.startswith('/covers/'):
        return img_url

    img_url = normalize_tmdb_image_url(img_url)

    try:
        response = _open_image_url(img_url)
        if response is None:
            print("Blocked unsafe image URL.")
            return None

        with response:
            if response.status_code == 200:
                content_type = (response.headers.get('Content-Type') or '').lower()
                if content_type and not content_type.startswith('image/'):
                    print("Blocked non-image content type.")
                    return None

                content_length = response.headers.get('Content-Length')
                if content_length:
                    try:
                        if int(content_length) > current_app.config['MAX_COVER_DOWNLOAD_BYTES']:
                            print("Blocked image download above size limit.")
                            return None
                    except ValueError:
                        pass

                filename = f"{uuid.uuid4().hex}.jpg"
                filepath = os.path.join(current_app.config['COVERS_FOLDER'], filename)

                downloaded = 0
                oversized = False
                with open(filepath, 'wb') as f:
                    for chunk in response.iter_content(8192):
                        if not chunk:
                            continue
                        downloaded += len(chunk)
                        if downloaded > current_app.config['MAX_COVER_DOWNLOAD_BYTES']:
                            oversized = True
                            break
                        f.write(chunk)

                if oversized:
                    if os.path.exists(filepath):
                        os.remove(filepath)
                    print("Stopped oversized image download.")
                    return None

                return f"covers/{filename}"
    except Exception as e:
        print(f"Error downloading image: {e}")
    return None


def _tmdb_api_key():
    from app.models import Settings
    settings = Settings.query.first()
    return settings.tmdb_api_key if settings and settings.tmdb_api_key else None


def search_tmdb(query, type='movie', lang=None, year=None):
    api_key = _tmdb_api_key()
    if not api_key:
        _log_error('tmdb_search', 'no TMDB API key configured')
        return []

    if lang is None:
        lang = get_locale()
    normalized_query = unicodedata.normalize('NFC', str(query))

    explicit_year = re.fullmatch(r'\d{4}', str(year or '').strip())
    year_in_query = re.search(r'\s*\((\d{4})\)', normalized_query)
    search_year = explicit_year.group(0) if explicit_year else (year_in_query.group(1) if year_in_query else None)

    clean_query = re.sub(r'\s*\(\d{4}\).*', '', normalized_query).strip()
    encoded_query = urllib.parse.quote(clean_query)
    url = f"https://api.themoviedb.org/3/search/{type}?api_key={api_key}&query={encoded_query}&language={lang}"

    if search_year:
        url += f"&{'first_air_date_year' if type == 'tv' else 'primary_release_year'}={search_year}"

    try:
        response = _http_session().get(url, timeout=5)
        if response.status_code == 200:
            return [r for r in response.json().get('results', []) if r.get('poster_path')]
        return []
    except Exception as e:
        _log_error('tmdb_search', e.__class__.__name__)
        return []


def _tmdb_keys(tmdb_type):
    if tmdb_type == 'tv':
        return 'name', 'original_name', 'first_air_date'
    return 'title', 'original_title', 'release_date'


def _tmdb_detail(tmdb_id, path, lang, append=None):
    api_key = _tmdb_api_key()
    if not api_key or not tmdb_id:
        return {}

    url = f"https://api.themoviedb.org/3/{path}/{tmdb_id}?api_key={api_key}&language={lang}"
    if append:
        url += f"&append_to_response={append}"
    try:
        r = _http_session().get(url, timeout=5)
        if r.status_code == 200:
            return r.json()
    except Exception as e:
        _log_error('tmdb_detail', e.__class__.__name__)
    return {}


def _extract_cast(detail_payload, limit=15):
    names = []
    seen = set()
    for person in (detail_payload.get('credits') or {}).get('cast', []):
        name = (person.get('name') or '').strip()
        if name and name not in seen:
            seen.add(name)
            names.append(name)
            if len(names) >= limit:
                break
    return ', '.join(names)


def fetch_tmdb_bilingual(query, tmdb_type='movie', year=None):
    """Search TMDB in DE and EN and merge fields for the same TMDB id."""
    res_de = search_tmdb(query, tmdb_type, lang='de', year=year)
    res_en = search_tmdb(query, tmdb_type, lang='en', year=year)
    if not res_de and not res_en:
        return None

    title_key, original_key, date_key = _tmdb_keys(tmdb_type)
    path = 'tv' if tmdb_type == 'tv' else 'movie'

    if res_de:
        de = res_de[0]
        en = next((r for r in res_en if r.get('id') == de.get('id')), None) or _tmdb_detail(de.get('id'), path, 'en', append='credits')
    else:
        en = res_en[0]
        de = _tmdb_detail(en.get('id'), path, 'de', append='credits')

    pick = de or en
    credits_src = de if 'credits' in de else (en if 'credits' in en else _tmdb_detail(pick.get('id'), path, 'en', append='credits'))

    return {
        'tmdb_id': pick.get('id'),
        'original_title': pick.get(original_key) or '',
        'year': (pick.get(date_key) or '')[:4],
        'release_date': pick.get(date_key) or None,
        'poster_path': pick.get('poster_path'),
        'vote_average': pick.get('vote_average'),
        'title_de': de.get(title_key) or pick.get(title_key, ''),
        'title_en': en.get(title_key) or pick.get(title_key, ''),
        'description_de': de.get('overview') or '',
        'description_en': en.get('overview') or '',
        'cast': _extract_cast(credits_src),
    }


def fetch_tmdb_bilingual_by_id(tmdb_id, tmdb_type='movie'):
    path = 'tv' if tmdb_type == 'tv' else 'movie'
    title_key, original_key, date_key = _tmdb_keys(tmdb_type)

    de = _tmdb_detail(tmdb_id, path, 'de', append='credits')
    en = _tmdb_detail(tmdb_id, path, 'en', append=None if de else 'credits')
    src = de or en
    if not src:
        return None

    return {
        'tmdb_id': src.get('id'),
        'original_title': src.get(original_key) or '',
        'year': (src.get(date_key) or '')[:4],
        'release_date': src.get(date_key) or None,
        'poster_path': src.get('poster_path'),
        'vote_average': src.get('vote_average'),
        'title_de': de.get(title_key) or src.get(title_key, ''),
        'title_en': en.get(title_key) or src.get(title_key, ''),
        'description_de': de.get('overview') or '',
        'description_en': en.get('overview') or '',
        'cast': _extract_cast(de if de else en),
    }


def fetch_tmdb_trailers(tmdb_id, tmdb_type):
    """Fetch best YouTube trailer key per language; '' = none available, None = lookup failed."""
    api_key = _tmdb_api_key()
    if not api_key or not tmdb_id:
        return None

    path = 'tv' if tmdb_type == 'series' else 'movie'
    url = (f"https://api.themoviedb.org/3/{path}/{tmdb_id}/videos"
           f"?api_key={api_key}&include_video_language=de,en,null")
    try:
        response = _http_session().get(url, timeout=5)
        if response.status_code != 200:
            return None
        results = response.json().get('results', [])
    except Exception as e:
        _log_error('tmdb_trailers', e.__class__.__name__)
        return None

    youtube = [v for v in results if v.get('site') == 'YouTube' and v.get('key')]

    def best_for(lang):
        def score(video):
            iso = (video.get('iso_639_1') or '').lower()
            return (
                0 if iso == lang else (1 if iso == 'en' else 2),
                {'Trailer': 0, 'Teaser': 1}.get(video.get('type'), 2),
                0 if video.get('official') else 1,
            )
        ranked = sorted(youtube, key=score)
        return ranked[0]['key'] if ranked else ''

    return {'de': best_for('de'), 'en': best_for('en')}


def other_locale(lang=None):
    return 'en' if (lang or get_locale()) == 'de' else 'de'


def localize(media, field):
    lang = get_locale()
    for attr in (f"{field}_{lang}", f"{field}_{other_locale(lang)}", field):
        value = getattr(media, attr, None)
        if value:
            return value
    return None


def normalize_search_text(value):
    """Lowercase and strip diacritics for SQLite accent-insensitive search/sort."""
    if value is None:
        return None
    decomposed = unicodedata.normalize('NFKD', str(value).casefold())
    return ''.join(ch for ch in decomposed if not unicodedata.combining(ch))
