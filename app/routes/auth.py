import time
from flask import Blueprint, render_template, request, redirect, url_for, flash, session, jsonify
from werkzeug.security import generate_password_hash, check_password_hash
from app import db
from app.models import User, Settings, get_or_create_settings
from app.utils import (
    get_text, login_required, _log_error, _audit_log, _http_session,
    _login_attempts, _login_rate_limit_key, _is_login_locked, _record_login_failure,
    _clear_login_failures, MIN_PASSWORD_LENGTH, session_fingerprint
)

auth_bp = Blueprint('auth', __name__)


def _start_session(user):
    session.clear()
    session.permanent = True
    session['user_id'] = user.id
    session['pw_fp'] = session_fingerprint(user.password)


@auth_bp.route('/setup', methods=['GET', 'POST'])
def setup():
    try:
        if User.query.first():
            return redirect(url_for('views.index'))
    except Exception:
        pass

    if request.method == 'POST':
        username = (request.form.get('username') or '').strip()
        password = request.form.get('password') or ''
        confirm_password = request.form.get('confirm_password') or ''

        if not username or len(username) < 3:
            flash(get_text('msg_username_too_short'), "error")
        elif len(password) < MIN_PASSWORD_LENGTH:
            flash(get_text('msg_pw_too_short').replace('{min}', str(MIN_PASSWORD_LENGTH)), "error")
        elif password != confirm_password:
            flash(get_text('msg_pw_mismatch'), "error")
        else:
            user = User(
                username=username,
                password=generate_password_hash(password, method='scrypt')
            )
            db.session.add(user)
            db.session.add(Settings(tmdb_api_key=(request.form.get('api_key') or '').strip()))
            db.session.commit()

            _start_session(user)
            flash(get_text('msg_setup_success'), "success")
            return redirect(url_for('views.index'))
    return render_template('setup.html')


@auth_bp.route('/api/test_tmdb', methods=['POST'])
def api_test_tmdb():
    """Verify API key during initial setup or while authenticated."""
    if User.query.first() is not None and 'user_id' not in session:
        return jsonify({'status': 'error', 'message': 'Forbidden'}), 403
    try:
        data = request.get_json(silent=True) or {}
        api_key = data.get('api_key')
        if not api_key:
            return jsonify({'status': 'error', 'message': get_text('err_api_key_missing')})

        url = f"https://api.themoviedb.org/3/configuration?api_key={api_key}"
        if _http_session().get(url, timeout=5).status_code == 200:
            return jsonify({'status': 'success'})
        return jsonify({'status': 'error'})
    except Exception as e:
        _log_error('api_test_tmdb', e.__class__.__name__)
        return jsonify({'status': 'error', 'message': 'Request failed'})


@auth_bp.route('/login', methods=['GET', 'POST'])
def login():
    if request.method == 'POST':
        now = time.time()
        rl_key = _login_rate_limit_key()
        username = (request.form.get('username') or '').strip().lower()
        if _is_login_locked(rl_key, now):
            entry = _login_attempts.get(rl_key, {})
            remaining_seconds = max(1, int(entry.get('locked_until', now) - now))
            remaining = (remaining_seconds + 59) // 60
            _audit_log('login_locked', username=username, remaining_minutes=remaining, stage=entry.get('lock_stage', 0))
            flash(get_text('msg_login_locked').replace('{minutes}', str(remaining)), "error")
            return render_template('login.html'), 429

        user = User.query.filter_by(username=request.form.get('username')).first()
        if user and check_password_hash(user.password, request.form.get('password') or ''):
            _clear_login_failures(rl_key)
            lang = session.get('lang')
            _start_session(user)
            if lang:
                session['lang'] = lang
            _audit_log('login_success', username=username)
            return redirect(url_for('views.index'))

        _record_login_failure(rl_key, now)
        _audit_log('login_failed', username=username)
        flash(get_text('msg_invalid_credentials'), "error")
    return render_template('login.html')


@auth_bp.route('/logout', methods=['POST'])
def logout():
    session.clear()
    return redirect(url_for('auth.login'))


@auth_bp.route('/update_account', methods=['POST'])
@login_required
def update_account():
    user = db.session.get(User, session.get('user_id'))
    if not user:
        session.pop('user_id', None)
        return redirect(url_for('auth.login'))

    settings = get_or_create_settings()

    if not check_password_hash(user.password, request.form.get('current_password') or ''):
        flash(get_text('msg_pw_incorrect'), "error")
        return redirect(url_for('views.index'))

    changes = False
    password_changed = False

    new_key = request.form.get('api_key')
    if new_key is not None and new_key.strip() != settings.tmdb_api_key:
        settings.tmdb_api_key = new_key.strip()
        changes = True

    new_pw = request.form.get('new_password')
    if new_pw and new_pw.strip():
        if len(new_pw) < MIN_PASSWORD_LENGTH:
            flash(get_text('msg_pw_too_short').replace('{min}', str(MIN_PASSWORD_LENGTH)), "error")
            return redirect(url_for('views.index'))
        if new_pw != request.form.get('confirm_password'):
            flash(get_text('msg_pw_mismatch'), "error")
            return redirect(url_for('views.index'))
        user.password = generate_password_hash(new_pw, method='scrypt')
        changes = True
        password_changed = True

    if changes:
        db.session.commit()
        if password_changed:
            # Re-bind this session cookie while invalidating all others issued for the old hash.
            session['pw_fp'] = session_fingerprint(user.password)
            _audit_log('password_changed')
        flash(get_text('msg_account_updated'), "success")
    else:
        flash(get_text('msg_no_changes'), "info")
    return redirect(url_for('views.index'))
