import urllib.parse
from flask import Blueprint, render_template, request, redirect, url_for, session, flash, jsonify
from app import db
from app.models import Settings, Media, library_stats
from app.utils import (
    login_required, get_locale, get_text, download_and_save_image,
    fetch_tmdb_bilingual, fetch_tmdb_bilingual_by_id, delete_cover_file,
    other_locale, normalize_season_value, _audit_log, _log_error,
)

views_bp = Blueprint('views', __name__)


@views_bp.route('/')
@login_required
def index():
    settings_entry = Settings.query.first()
    return render_template(
        'index.html',
        stats=library_stats(),
        current_api_key=settings_entry.tmdb_api_key if settings_entry else "",
        current_import_token=settings_entry.import_token if settings_entry else None,
    )


@views_bp.route('/set_language/<lang>')
def set_language(lang):
    if lang in ('de', 'en'):
        session['lang'] = lang

    referrer = request.referrer
    if referrer:
        try:
            ref = urllib.parse.urlparse(referrer)
            host = urllib.parse.urlparse(request.host_url)
            if ref.scheme in {'http', 'https'} and ref.netloc == host.netloc:
                return redirect(referrer)
        except Exception:
            pass

    return redirect(url_for('views.index'))


@views_bp.route('/add', methods=['POST'])
@login_required
def add_media():
    form_title = (request.form.get('title') or '').strip()
    is_ajax = request.headers.get('X-Requested-With') == 'fetch'
    if not form_title:
        if is_ajax:
            return jsonify({'status': 'error', 'message': get_text('msg_title_required')}), 400
        flash(get_text('msg_title_required'), "error")
        return redirect(url_for('views.index'))

    form_type = request.form.get('type') or 'movie'
    season_str = normalize_season_value(request.form.get('season')) if form_type == 'series' else ""
    local_cover = download_and_save_image(request.form.get('cover_url')) if request.form.get('cover_url') else ""

    try:
        rating_val = float(request.form.get('rating', 0.0))
    except (ValueError, TypeError):
        rating_val = 0.0

    form_desc = request.form.get('description') or ''
    form_year = request.form.get('year') or ''
    tmdb_id_raw = request.form.get('tmdb_id', '').strip()

    title_de = title_en = form_title
    description_de = description_en = form_desc
    tmdb_id = None
    release_date = None
    original_title = ''
    cast = None

    if tmdb_id_raw:
        tmdb_type = 'tv' if form_type == 'series' else 'movie'
        bilingual = None
        try:
            bilingual = fetch_tmdb_bilingual_by_id(int(tmdb_id_raw), tmdb_type)
        except (TypeError, ValueError):
            pass
        if not bilingual:
            bilingual = fetch_tmdb_bilingual(form_title, tmdb_type, form_year)
        if bilingual:
            title_de = bilingual['title_de'] or form_title
            title_en = bilingual['title_en'] or form_title
            description_de = bilingual['description_de'] or form_desc
            description_en = bilingual['description_en'] or form_desc
            tmdb_id = bilingual['tmdb_id']
            release_date = bilingual.get('release_date')
            original_title = bilingual.get('original_title') or ''
            cast = bilingual.get('cast')
            if bilingual.get('vote_average'):
                rating_val = bilingual['vote_average']

    new_entry = Media(
        title=original_title or form_title or title_de or title_en,
        type=form_type,
        format=request.form.get('format'),
        storage_location=request.form.get('storage_location'),
        quality=request.form.get('quality'),
        season=season_str,
        cover_url=local_cover,
        description=form_desc or description_de or description_en,
        year=form_year,
        note=request.form.get('note'),
        rating=rating_val,
        tmdb_id=tmdb_id,
        release_date=release_date,
        title_de=title_de,
        title_en=title_en,
        description_de=description_de,
        description_en=description_en,
        cast=cast,
    )
    db.session.add(new_entry)
    db.session.commit()
    if is_ajax:
        return jsonify({'status': 'success', 'id': new_entry.id})
    return redirect(url_for('views.index'))


@views_bp.route('/edit/<int:id>', methods=['POST'])
@login_required
def edit_media(id):
    media = db.get_or_404(Media, id)

    form_title = request.form.get('title') or ''
    form_desc = request.form.get('description') or ''
    form_year = request.form.get('year') or ''
    tmdb_id_raw = request.form.get('tmdb_id', '').strip()

    try:
        tmdb_id_value = int(tmdb_id_raw) if tmdb_id_raw else None
    except (TypeError, ValueError):
        tmdb_id_value = None

    if tmdb_id_value:
        tmdb_type = 'tv' if media.type == 'series' else 'movie'
        bilingual = fetch_tmdb_bilingual_by_id(tmdb_id_value, tmdb_type)
        if bilingual:
            media.title_de = bilingual['title_de'] or form_title
            media.title_en = bilingual['title_en'] or form_title
            media.description_de = bilingual['description_de'] or form_desc
            media.description_en = bilingual['description_en'] or form_desc
            media.tmdb_id = bilingual['tmdb_id']
            if bilingual.get('original_title'):
                media.title = bilingual['original_title']
            if bilingual.get('release_date') and not media.release_date:
                media.release_date = bilingual['release_date']
            if 'cast' in bilingual:
                media.cast = bilingual['cast']
            if bilingual.get('vote_average'):
                media.rating = bilingual['vote_average']
        else:
            media.title_de = media.title_de or form_title
            media.title_en = media.title_en or form_title
            media.description_de = form_desc
            media.description_en = form_desc
    else:
        # Preserve existing translations in the inactive language during manual edits.
        lang = get_locale()
        other = other_locale(lang)
        setattr(media, f'title_{lang}', form_title)
        setattr(media, f'description_{lang}', form_desc)
        if not getattr(media, f'title_{other}'):
            setattr(media, f'title_{other}', form_title)
        if not getattr(media, f'description_{other}'):
            setattr(media, f'description_{other}', form_desc)

    if not media.title:
        media.title = form_title
    if not media.description:
        media.description = form_desc

    media.year = form_year
    media.storage_location = request.form.get('storage_location')
    media.note = request.form.get('note')
    media.quality = request.form.get('quality')
    media.format = request.form.get('format')

    new_url = (request.form.get('cover_url') or '').strip()
    if new_url != media.cover_url and new_url.startswith(('http://', 'https://')):
        local = download_and_save_image(new_url)
        if local:
            delete_cover_file(media.cover_url)
            media.cover_url = local
    elif not new_url:
        delete_cover_file(media.cover_url)
        media.cover_url = ""

    media.season = normalize_season_value(request.form.get('season')) if media.type == 'series' else ""

    db.session.commit()
    return redirect(url_for('views.index'))


@views_bp.route('/bulk_edit', methods=['POST'])
@login_required
def bulk_edit():
    data = request.get_json(silent=True) or {}
    ids = data.get('ids', [])
    updates = data.get('updates', {})

    if not isinstance(ids, list) or not isinstance(updates, dict):
        _audit_log('bulk_edit_invalid_payload')
        return {'status': 'error', 'message': 'Invalid payload'}

    if not ids or not updates:
        return {'status': 'error', 'message': 'No IDs or updates provided'}

    try:
        safe_ids = [int(mid) for mid in ids]
        changed_fields = sorted(k for k in updates if k in {'storage_location', 'note', 'format'})
        items = Media.query.filter(Media.id.in_(safe_ids)).all()
        for media in items:
            for field in changed_fields:
                setattr(media, field, updates[field])

        db.session.commit()
        _audit_log('bulk_edit_success', requested_count=len(safe_ids), updated_count=len(items), fields=changed_fields)
        return {'status': 'success', 'count': len(items)}
    except (ValueError, TypeError):
        _audit_log('bulk_edit_invalid_ids')
        return {'status': 'error', 'message': 'Invalid ID format'}
    except Exception as e:
        db.session.rollback()
        _log_error('bulk_edit', e)
        _audit_log('bulk_edit_failed')
        return {'status': 'error', 'message': 'Update failed'}


@views_bp.route('/delete/<int:id>', methods=['POST'])
@login_required
def delete_media(id):
    media = db.get_or_404(Media, id)
    delete_cover_file(media.cover_url)
    db.session.delete(media)
    db.session.commit()
    return redirect(url_for('views.index'))


@views_bp.route('/delete_bulk', methods=['POST'])
@login_required
def delete_bulk():
    data = request.get_json(silent=True) or {}
    ids = data.get('ids', [])
    if not isinstance(ids, list):
        _audit_log('bulk_delete_invalid_payload')
        return {'status': 'error', 'message': 'Invalid payload'}

    if not ids:
        return {'status': 'error'}

    try:
        safe_ids = [int(mid) for mid in ids]
    except (ValueError, TypeError):
        _audit_log('bulk_delete_invalid_ids')
        return {'status': 'error', 'message': 'Invalid ID format'}

    items = Media.query.filter(Media.id.in_(safe_ids)).all()
    for m in items:
        delete_cover_file(m.cover_url)

    Media.query.filter(Media.id.in_(safe_ids)).delete(synchronize_session=False)
    db.session.commit()
    _audit_log('bulk_delete_success', deleted_count=len(items), requested_count=len(safe_ids))
    return {'status': 'success'}
