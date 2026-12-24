import os
import datetime
from dotenv import load_dotenv

basedir = os.path.abspath(os.path.dirname(__file__))
# Load variables from .env file if present
load_dotenv(os.path.join(basedir, '.env'))

def _read_positive_int_env(name, default):
    raw = os.environ.get(name)
    if raw is None:
        return default
    try:
        value = int(raw)
        return value if value > 0 else default
    except (TypeError, ValueError):
        return default

def _resolve_secret_key(data_dir):
    """Return SECRET_KEY from env, or persist a generated key inside DATA_DIR."""
    env_key = os.environ.get('SECRET_KEY')
    if env_key:
        return env_key

    import secrets
    key_path = os.path.join(data_dir, '.secret_key')
    try:
        if os.path.isfile(key_path):
            with open(key_path, 'r', encoding='utf-8') as f:
                stored = f.read().strip()
                if stored:
                    return stored
        os.makedirs(data_dir, exist_ok=True)
        generated = secrets.token_hex(32)
        fd = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(generated)
        return generated
    except OSError:
        print("WARNING: Could not persist SECRET_KEY in DATA_DIR. Using ephemeral key (sessions will reset on restart).")
        return secrets.token_hex(32)


class Config:
    # Application version — single source of truth
    APP_VERSION = "1.12.1"

    HOST = os.environ.get('HOST', '0.0.0.0')
    PORT = _read_positive_int_env('PORT', 5000)

    # Paths (with fallbacks if not set in .env)
    DATA_DIR = os.environ.get('DATA_DIR', os.path.join(basedir, 'data'))
    SECRET_KEY = _resolve_secret_key(DATA_DIR)
    DB_PATH = os.path.join(DATA_DIR, 'mediadex.db')
    # Covers sit with the database, so data/ holds everything worth backing up.
    # Up to 1.9 they lived in app/static/covers; create_app() moves them over.
    COVERS_FOLDER = os.path.join(DATA_DIR, 'covers')
    LEGACY_COVERS_FOLDER = os.path.join(basedir, 'app', 'static', 'covers')
    BACKUP_FOLDER = os.path.join(DATA_DIR, 'backups')

    # SQLAlchemy
    SQLALCHEMY_DATABASE_URI = f'sqlite:///{DB_PATH}'
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    # Security & Sessions
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = 'Lax'
    # Convert string "1" or "True" from .env to boolean
    SESSION_COOKIE_SECURE = os.environ.get('SESSION_COOKIE_SECURE', '0').lower() in ['1', 'true', 'yes']

    # Only behind a reverse proxy: trust its X-Forwarded-* headers. Without one,
    # any client could set X-Forwarded-For itself and pose as a new address on
    # every login attempt, which would void the login lockout.
    TRUST_PROXY = os.environ.get('TRUST_PROXY', '0').lower() in ['1', 'true', 'yes']

    # Entries processed per /fix_metadata_bulk call. Each costs up to two TMDB
    # requests, so batches stay small enough to finish inside any proxy timeout.
    METADATA_BATCH_SIZE = _read_positive_int_env('METADATA_BATCH_SIZE', 25)

    # Sessions expire after this many days of inactivity (sliding window).
    SESSION_LIFETIME_DAYS = _read_positive_int_env('SESSION_LIFETIME_DAYS', 14)
    PERMANENT_SESSION_LIFETIME = datetime.timedelta(days=SESSION_LIFETIME_DAYS)

    # CSRF tokens live as long as the session instead of Flask-WTF's one-hour
    # default, so a page left open still saves. They stay bound to the session.
    WTF_CSRF_TIME_LIMIT = None

    # Content Security Policy.
    # Both script-src and style-src are strict: all JavaScript and CSS live in
    # files under /static, with no inline scripts, event handlers or <style>
    # blocks, so injected markup can neither execute nor restyle the page.
    CONTENT_SECURITY_POLICY = "; ".join([
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' data: https:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
        "frame-ancestors 'none'",
        "form-action 'self'",
        "base-uri 'self'",
        "object-src 'none'",
    ])

    # Poster size requested from TMDB for locally stored covers. Covers are
    # never displayed wider than 256 px, so w500 already serves high-DPI
    # screens; 'original' would store roughly ten times the bytes for no
    # visible gain. Unknown values fall back to the default.
    _TMDB_POSTER_SIZES = {'w92', 'w154', 'w185', 'w342', 'w500', 'w780', 'original'}
    TMDB_POSTER_SIZE = os.environ.get('TMDB_POSTER_SIZE', 'w500')
    if TMDB_POSTER_SIZE not in _TMDB_POSTER_SIZES:
        TMDB_POSTER_SIZE = 'w500'

    # Upload Limits
    MAX_UPLOAD_MB = _read_positive_int_env('MAX_UPLOAD_MB', 10)
    MAX_CONTENT_LENGTH = MAX_UPLOAD_MB * 1024 * 1024
    MAX_COVER_DOWNLOAD_BYTES = 5 * 1024 * 1024  # 5 MB hard limit for SSRF protection

    # Login rate-limiting constants
    LOGIN_MAX_ATTEMPTS = 5
    LOGIN_LOCK_SECONDS_STAGE1 = 5 * 60
    LOGIN_LOCK_SECONDS_STAGE2 = 30 * 60
