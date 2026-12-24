import os
import shutil
import hashlib
from flask import Flask, request, redirect, url_for, render_template, jsonify, flash, send_from_directory
from flask_sqlalchemy import SQLAlchemy
from flask_wtf.csrf import CSRFProtect
from werkzeug.exceptions import RequestEntityTooLarge
from werkzeug.middleware.proxy_fix import ProxyFix
from config import Config

db = SQLAlchemy()
csrf = CSRFProtect()

_SETUP_FLAG = 'mediadex_setup_complete'


def _configure_sqlite(engine):
    """Enable WAL concurrency and register md_norm() on every SQLite connection.

    Hooking 'connect' ensures reconnects after engine.dispose() keep both.
    """
    from sqlalchemy import event
    from app.utils import normalize_search_text

    @event.listens_for(engine, "connect")
    def _on_connect(dbapi_connection, _record):
        dbapi_connection.create_function('md_norm', 1, normalize_search_text, deterministic=True)
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute('PRAGMA journal_mode=WAL')
            cursor.execute('PRAGMA synchronous=NORMAL')
            cursor.execute('PRAGMA busy_timeout=5000')
        finally:
            cursor.close()


def _move_legacy_covers(app):
    """Idempotently move pre-1.10 covers from app/static/covers into data/covers."""
    legacy = app.config['LEGACY_COVERS_FOLDER']
    if not os.path.isdir(legacy):
        return
    target = app.config['COVERS_FOLDER']
    moved = 0
    for name in os.listdir(legacy):
        source = os.path.join(legacy, name)
        if os.path.isfile(source) and not os.path.exists(os.path.join(target, name)):
            shutil.move(source, os.path.join(target, name))
            moved += 1
    if moved:
        print(f"Migration: Moved {moved} covers to {target}")
    if not os.listdir(legacy):
        os.rmdir(legacy)


def reset_setup_cache():
    """Force re-checking admin existence after a database restore."""
    from flask import current_app
    current_app.extensions[_SETUP_FLAG] = False


def create_app():
    app = Flask(__name__)
    app.config.from_object(Config)

    if app.config['TRUST_PROXY']:
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1, x_prefix=1)

    db.init_app(app)
    csrf.init_app(app)

    for folder in (app.config['DATA_DIR'], app.config['COVERS_FOLDER'], app.config['BACKUP_FOLDER']):
        os.makedirs(folder, exist_ok=True)
    _move_legacy_covers(app)

    from app.routes.auth import auth_bp
    from app.routes.views import views_bp
    from app.routes.api import api_bp
    from app.routes.system import system_bp

    app.register_blueprint(auth_bp)
    app.register_blueprint(views_bp)
    app.register_blueprint(api_bp)
    app.register_blueprint(system_bp)

    # Fingerprinted static URLs allow safe 1-year browser caching across deploys.
    asset_hashes = {}

    def asset(filename):
        digest = asset_hashes.get(filename)
        if digest is None:
            with open(os.path.join(app.static_folder, filename), 'rb') as f:
                digest = hashlib.sha256(f.read()).hexdigest()[:12]
            asset_hashes[filename] = digest
        return url_for('static', filename=filename, v=digest)

    default_max_age = app.get_send_file_max_age

    def static_max_age(filename):
        if request.endpoint == 'static' and request.args.get('v'):
            return 365 * 24 * 3600
        return default_max_age(filename)

    app.get_send_file_max_age = static_max_age

    @app.context_processor
    def inject_lang():
        from flask_wtf.csrf import generate_csrf
        from app.utils import get_locale, load_language
        lang = get_locale()
        texts = load_language(lang)
        return dict(
            _=lambda key: texts.get(key, key),
            current_lang=lang,
            csrf_token=generate_csrf,
            version=app.config.get('APP_VERSION', ''),
            lang_texts=texts,
            asset=asset,
        )

    app.extensions[_SETUP_FLAG] = False

    @app.before_request
    def check_setup():
        if app.extensions.get(_SETUP_FLAG):
            return
        allowed = {'static', 'cover', 'health', 'auth.setup', 'views.set_language', 'auth.api_test_tmdb'}
        if request.endpoint and request.endpoint not in allowed:
            try:
                from app.models import User
                if User.query.first():
                    app.extensions[_SETUP_FLAG] = True
                    return
                return redirect(url_for('auth.setup'))
            except Exception:
                pass

    @app.errorhandler(RequestEntityTooLarge)
    def handle_file_too_large(_error):
        from app.utils import _audit_log
        _audit_log('upload_rejected_oversize')
        flash(f"Upload exceeds maximum size ({app.config['MAX_UPLOAD_MB']} MB).", "error")
        return redirect(url_for('views.index'))

    @app.errorhandler(404)
    def page_not_found(_error):
        if request.path.startswith('/api/'):
            return jsonify(error="Endpoint not found"), 404
        return render_template('404.html'), 404

    @app.errorhandler(500)
    def internal_server_error(e):
        from app.utils import _log_error
        _log_error('internal_server_error', e)
        if request.path.startswith('/api/'):
            return jsonify(error="Internal server error"), 500
        return render_template('500.html'), 500

    @app.after_request
    def set_security_headers(response):
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['X-Frame-Options'] = 'DENY'
        response.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
        response.headers['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=()'
        response.headers['Cross-Origin-Resource-Policy'] = 'same-origin'
        policy = app.config.get('CONTENT_SECURITY_POLICY')
        if policy:
            response.headers['Content-Security-Policy'] = policy
        return response

    @app.route('/apple-touch-icon.png')
    @app.route('/apple-touch-icon-precomposed.png')
    def apple_touch_icon_fallback():
        return send_from_directory(app.static_folder, 'apple-touch-icon.png', mimetype='image/png')

    @app.route('/covers/<path:filename>')
    def cover(filename):
        # Cover filenames are random UUIDs and never reused.
        return send_from_directory(app.config['COVERS_FOLDER'], filename, max_age=365 * 24 * 3600)

    @app.route('/health')
    def health():
        return jsonify(status="ok", version=app.config.get('APP_VERSION', '')), 200

    @app.route('/favicon.ico')
    def favicon_ico_fallback():
        return send_from_directory(app.static_folder, 'favicon.svg', mimetype='image/svg+xml')

    with app.app_context():
        _configure_sqlite(db.engine)
        db.create_all()

    return app
