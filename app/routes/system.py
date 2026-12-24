import io
import os
import json
import shutil
import sqlite3
import tempfile
import datetime
from flask import Blueprint, request, redirect, url_for, flash, session, send_file, current_app
from werkzeug.utils import secure_filename
from app import db, reset_setup_cache
from app.models import Media, check_db_schema
from app.utils import (
    login_required, get_text, _log_error, _audit_log,
    download_and_save_image, sanitize_cover_ref,
)

system_bp = Blueprint('system', __name__)


def _sqlite_snapshot(db_path):
    """Create a consistent SQLite snapshot via the backup API (safe under WAL/writes)."""
    fd, tmp_path = tempfile.mkstemp(suffix='.db')
    os.close(fd)
    try:
        src = sqlite3.connect(db_path)
        try:
            dst = sqlite3.connect(tmp_path)
            try:
                src.backup(dst)
            finally:
                dst.close()
        finally:
            src.close()
        with open(tmp_path, 'rb') as f:
            return f.read()
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


@system_bp.route('/backup')
@login_required
def backup_db():
    timestamp = datetime.datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    filename = f"mediadex_backup_{timestamp}.db"

    try:
        payload = _sqlite_snapshot(current_app.config['DB_PATH'])
    except Exception as e:
        _log_error('backup_db', e)
        flash("Backup Error.", "error")
        return redirect(url_for('views.index'))

    _audit_log('backup_downloaded', size_bytes=len(payload))
    return send_file(io.BytesIO(payload), as_attachment=True,
                     download_name=filename, mimetype='application/x-sqlite3')


@system_bp.route('/export_json')
@login_required
def export_json():
    data = [{
        'title': m.title,
        'year': m.year,
        'type': m.type,
        'format': m.format,
        'storage_location': m.storage_location,
        'quality': m.quality,
        'season': m.season,
        'cover_url': m.cover_url,
        'description': m.description,
        'rating': m.rating,
        'note': m.note,
        'date_added': m.date_added.strftime('%Y-%m-%d %H:%M:%S'),
        'tmdb_id': m.tmdb_id,
        'title_de': m.title_de,
        'title_en': m.title_en,
        'description_de': m.description_de,
        'description_en': m.description_en,
        'cast': m.cast,
    } for m in Media.query.all()]

    timestamp = datetime.datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    filename = f"library_backup_{timestamp}.json"

    try:
        payload = json.dumps(data, indent=4, ensure_ascii=False).encode('utf-8')
    except Exception as e:
        _log_error('export_json', e)
        flash("Export Error.", "error")
        return redirect(url_for('views.index'))

    _audit_log('export_downloaded', item_count=len(data))
    return send_file(io.BytesIO(payload), as_attachment=True,
                     download_name=filename, mimetype='application/json')


@system_bp.route('/restore', methods=['POST'])
@login_required
def restore_db():
    f = request.files.get('file')
    if not f or f.filename == '':
        _audit_log('restore_rejected_missing_file')
        return redirect(url_for('views.index'))

    n = secure_filename(f.filename)

    try:
        if n.endswith('.db'):
            tmp_fd, tmp_path = tempfile.mkstemp(suffix='.db', dir=current_app.config['BACKUP_FOLDER'])
            os.close(tmp_fd)
            try:
                f.save(tmp_path)
                conn = sqlite3.connect(tmp_path)
                try:
                    result = conn.execute("PRAGMA integrity_check").fetchone()
                finally:
                    conn.close()
                if result[0] != 'ok':
                    os.remove(tmp_path)
                    _audit_log('restore_db_integrity_failed', filename=n)
                    flash("Restore Error: Database integrity check failed.", "error")
                    return redirect(url_for('views.index'))

                # Close open connections and clear WAL sidecars before replacing the DB file.
                db_path = current_app.config['DB_PATH']
                db.session.remove()
                db.engine.dispose()
                for suffix in ('-wal', '-shm'):
                    sidecar = db_path + suffix
                    if os.path.exists(sidecar):
                        os.remove(sidecar)

                shutil.copy2(tmp_path, db_path)
                os.remove(tmp_path)
            except Exception as e:
                if os.path.exists(tmp_path):
                    os.remove(tmp_path)
                _log_error('restore_db.sqlite_validation', e)
                _audit_log('restore_db_failed', filename=n)
                flash("Restore Error: Invalid database file.", "error")
                return redirect(url_for('views.index'))

            db.create_all()
            check_db_schema()
            reset_setup_cache()
            _audit_log('restore_db_success', filename=n)
            flash(get_text('msg_db_restored'), "success")
            session.clear()
            return redirect(url_for('auth.login'))

        if n.endswith('.json'):
            try:
                data = json.load(f)
                count = 0
                for i in data:
                    if not i.get('title'):
                        continue

                    url = sanitize_cover_ref(i.get('cover_url'))
                    loc = (download_and_save_image(url) or "") if url.startswith(('http://', 'https://')) else url

                    try:
                        r_val = float(i.get('rating', 0.0))
                    except (ValueError, TypeError):
                        r_val = 0.0

                    legacy_title = i.get('title') or ''
                    legacy_desc = i.get('description') or ''
                    db.session.add(Media(
                        title=legacy_title,
                        type=i.get('type') or 'movie',
                        format=i.get('format') or '',
                        storage_location=i.get('storage_location') or '',
                        quality=i.get('quality') or '',
                        season=i.get('season') or '',
                        cover_url=loc,
                        description=legacy_desc,
                        year=str(i.get('year') or ''),
                        note=i.get('note') or '',
                        rating=r_val,
                        tmdb_id=i.get('tmdb_id') or None,
                        title_de=i.get('title_de') or legacy_title,
                        title_en=i.get('title_en') or legacy_title,
                        description_de=i.get('description_de') or legacy_desc,
                        description_en=i.get('description_en') or legacy_desc,
                        cast=i.get('cast') if isinstance(i.get('cast'), str) else None,
                    ))
                    count += 1

                db.session.commit()
                _audit_log('restore_json_success', filename=n, imported_count=count)
                flash(f"{count} {get_text('msg_json_imported')}", "success")
            except json.JSONDecodeError:
                _audit_log('restore_json_invalid_format', filename=n)
                flash("Error: Invalid JSON format.", "error")
            except Exception as e:
                db.session.rollback()
                _log_error('restore_db.json_import', e)
                _audit_log('restore_json_failed', filename=n)
                flash(get_text('err_json_import'), "error")
        else:
            _audit_log('restore_rejected_unsupported_type', filename=n)
            flash(get_text('file_type_error'), "error")

    except Exception as e:
        _log_error('restore_db', e)
        _audit_log('restore_failed')
        flash("System Restore Error.", "error")

    return redirect(url_for('views.index'))
