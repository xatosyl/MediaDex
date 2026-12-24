import os
import re
import secrets
from flask import Blueprint, request, jsonify, session, current_app
from sqlalchemy import or_, and_, func
from werkzeug.security import check_password_hash
from app import db, csrf
from app.models import Media, Settings, User, get_or_create_settings, library_stats
from app.utils import (
    login_required, get_text, get_locale, _audit_log,
    search_tmdb, fetch_tmdb_bilingual, fetch_tmdb_bilingual_by_id, fetch_tmdb_trailers,
    localize, download_and_save_image, cover_disk_path, sanitize_cover_ref,
    normalize_search_text, merge_season_ranges, normalize_season_value,
    cover_src, TMDB_IMAGE_PREFIX
)

api_bp = Blueprint('api', __name__)

# Whole-token filters on ' • '-delimited quality strings so "Dolby Digital"
# does not match "Dolby Digital Plus"; trailing % allows profile/channel suffixes.
HDR_FILTERS = {
    'any': ['Dolby Vision%', 'HDR', 'HDR10', 'HDR10+'],
    'dv': ['Dolby Vision%'],
    'hdr10': ['HDR10'],
    'hdr10plus': ['HDR10+'],
}
AUDIO_FILTERS = {
    'atmos': ['Dolby Atmos'],
    'dts': ['DTS%'],
    'ddp': ['Dolby Digital Plus', 'EAC3%'],
    'dd': ['Dolby Digital', 'AC3%'],
}


def _quality_has(parts):
    sep = ' • '
    return or_(*[
        cond for part in parts for cond in (
            Media.quality.like(part),
            Media.quality.like(f'{part}{sep}%'),
            Media.quality.like(f'%{sep}{part}'),
            Media.quality.like(f'%{sep}{part}{sep}%'),
        )
    ])


def _storage_locations():
    rows = db.session.query(Media.storage_location, func.count()).filter(
        Media.storage_location.isnot(None), Media.storage_location != ''
    ).group_by(Media.storage_location).all()
    natural = lambda s: [int(p) if p.isdigit() else p for p in re.split(r'(\d+)', s.casefold())]
    return [{'name': name, 'count': count} for name, count in sorted(rows, key=lambda r: natural(r[0]))]


@api_bp.route('/api/library_search')
@login_required
def api_library_search():
    page = request.args.get('page', 1, type=int)
    per_page_arg = request.args.get('per_page', 50, type=int)
    per_page = per_page_arg if per_page_arg in (10, 25, 50, 100, 250) else 50

    query_str = request.args.get('q', '', type=str)
    filter_type = request.args.get('type', 'all', type=str)
    filter_quality = request.args.get('quality', 'all', type=str)
    filter_year = request.args.get('year', '', type=str)
    filter_format = request.args.get('format', 'all', type=str)
    filter_storage = request.args.get('storage', 'all', type=str)
    filter_hdr = request.args.get('hdr', 'all', type=str)
    filter_audio = request.args.get('audio', 'all', type=str)
    only_duplicates = request.args.get('duplicates') == '1'

    sort_by = request.args.get('sort_by', None, type=str)
    sort_dir = request.args.get('sort_dir', 'asc', type=str)
    if only_duplicates and not sort_by:
        sort_by, sort_dir = 'title', 'asc'

    query = Media.query

    if query_str:
        search_cols = (Media.title_de, Media.title_en, Media.title, Media.cast)

        def matches(patterns):
            return or_(*[func.md_norm(col).like(p) for col in search_cols for p in patterns])

        if query_str.startswith('"') and query_str.endswith('"') and len(query_str) > 2:
            exact = normalize_search_text(query_str[1:-1])
            query = query.filter(matches([f'% {exact} %', f'{exact} %', f'% {exact}', exact]))
        else:
            query = query.filter(matches([f'%{normalize_search_text(query_str)}%']))

    if filter_type != 'all':
        query = query.filter(Media.type == filter_type)
    if filter_quality != 'all':
        query = query.filter(Media.quality.ilike(f'%{filter_quality}%'))
    if filter_year:
        query = query.filter(Media.year == filter_year)
    if filter_format != 'all':
        query = query.filter(Media.format == filter_format)
    if filter_storage != 'all':
        query = query.filter(Media.storage_location == filter_storage)
    if filter_hdr in HDR_FILTERS:
        query = query.filter(_quality_has(HDR_FILTERS[filter_hdr]))
    if filter_audio in AUDIO_FILTERS:
        query = query.filter(_quality_has(AUDIO_FILTERS[filter_audio]))
    if only_duplicates:
        duplicates = db.session.query(Media.tmdb_id, Media.type).filter(
            Media.tmdb_id.isnot(None)
        ).group_by(Media.tmdb_id, Media.type).having(func.count() > 1).subquery()
        query = query.join(duplicates, and_(Media.tmdb_id == duplicates.c.tmdb_id,
                                            Media.type == duplicates.c.type))

    allowed_sort = {'title', 'format', 'type', 'quality', 'storage_location', 'year', 'note', 'date_added', 'rating'}
    if sort_by in allowed_sort:
        sort_column = getattr(Media, sort_by)
        if sort_by == 'year':
            primary = sort_column.desc().nullslast() if sort_dir == 'desc' else sort_column.asc().nullslast()
            secondary = Media.release_date.desc().nullslast() if sort_dir == 'desc' else Media.release_date.asc().nullslast()
            query = query.order_by(primary, secondary, Media.date_added.desc())
        elif sort_by == 'title':
            lang = get_locale()
            primary_col = Media.title_de if lang == 'de' else Media.title_en
            fallback_col = Media.title_en if lang == 'de' else Media.title_de
            shown = func.md_norm(func.coalesce(primary_col, fallback_col, Media.title))
            query = query.order_by(shown.desc() if sort_dir == 'desc' else shown.asc(), Media.id.asc())
        else:
            direction = sort_column.desc().nullslast() if sort_dir == 'desc' else sort_column.asc().nullslast()
            query = query.order_by(direction)
    else:
        query = query.order_by(Media.date_added.desc())

    pagination = query.paginate(page=page, per_page=per_page, error_out=False)

    items = [{
        'id': media.id,
        'title': localize(media, 'title'),
        'type': media.type,
        'format': media.format,
        'storage_location': media.storage_location,
        'quality': media.quality,
        'season': media.season,
        'cover_url': cover_src(media.cover_url),
        'description': localize(media, 'description'),
        'year': media.year,
        'note': media.note,
        'rating': media.rating,
        'cast': media.cast or '',
    } for media in pagination.items]

    return jsonify({
        'items': items,
        'has_next': pagination.has_next,
        'has_prev': pagination.has_prev,
        'next_page': pagination.next_num,
        'prev_page': pagination.prev_num,
        'page': pagination.page,
        'total_pages': pagination.pages,
        'total_items': pagination.total,
        'storage_locations': _storage_locations(),
        'stats': library_stats(),
    })


@api_bp.route('/api/search_tmdb', methods=['POST'])
@login_required
def api_search_tmdb():
    data = request.get_json(silent=True) or {}
    query = (data.get('query') or data.get('title') or '').strip()
    if not query:
        return jsonify({'status': 'error', 'message': 'Missing query', 'results': []})

    tmdb_type = 'tv' if data.get('type') == 'series' else 'movie'
    results = search_tmdb(query, tmdb_type)
    poster_size = current_app.config['TMDB_POSTER_SIZE']

    formatted = []
    for r in results:
        date_val = r.get('first_air_date') if tmdb_type == 'tv' else r.get('release_date')
        formatted.append({
            'id': r.get('id'),
            'title': r.get('name') if tmdb_type == 'tv' else r.get('title'),
            'original_title': r.get('original_name') if tmdb_type == 'tv' else r.get('original_title'),
            'year': (date_val or '')[:4],
            'overview': r.get('overview', ''),
            'poster_path': f"{TMDB_IMAGE_PREFIX}{poster_size}{r['poster_path']}" if r.get('poster_path') else None,
            'vote_average': r.get('vote_average', 0),
        })

    return jsonify({'status': 'success', 'results': formatted})


def _resolve_cover(raw, existing=None):
    reference = sanitize_cover_ref(raw)
    if not reference.startswith(('http://', 'https://')):
        return reference

    if existing:
        local = cover_disk_path(existing)
        if local and os.path.exists(local):
            return existing

    return download_and_save_image(reference) or reference


def _metadata_gaps(item):
    if not item.cover_url or item.cover_url.startswith(('http://', 'https://')):
        cover_missing = True
    else:
        path = cover_disk_path(item.cover_url)
        cover_missing = not path or not os.path.exists(path)

    return {
        'bilingual': not item.tmdb_id,
        'release_date': not item.release_date,
        'desc': not item.description or len(item.description) < 10,
        'desc_de': not item.description_de or len(item.description_de) < 10,
        'desc_en': not item.description_en or len(item.description_en) < 10,
        'cover': cover_missing,
        'trailer': bool(item.tmdb_id) and item.trailer_de is None and item.trailer_en is None,
        'cast': item.cast is None,
    }


def _refresh_metadata(item, force=False):
    gaps = _metadata_gaps(item)
    if not force and not any(gaps.values()):
        return False

    changed = False
    tmdb_type = 'tv' if item.type == 'series' else 'movie'

    if gaps['trailer'] or (force and item.tmdb_id):
        trailers = fetch_tmdb_trailers(item.tmdb_id, item.type)
        if trailers:
            item.trailer_de = trailers['de']
            item.trailer_en = trailers['en']
            changed = True

    if not force and not any(value for key, value in gaps.items() if key != 'trailer'):
        return changed

    bilingual = (fetch_tmdb_bilingual_by_id(item.tmdb_id, tmdb_type)
                 if item.tmdb_id else fetch_tmdb_bilingual(item.title, tmdb_type, item.year))
    if not bilingual:
        return None if not changed else changed

    if gaps['bilingual']:
        for lang in ('de', 'en'):
            if bilingual[f'title_{lang}']:
                setattr(item, f'title_{lang}', bilingual[f'title_{lang}'])
                changed = True
            if bilingual[f'description_{lang}']:
                setattr(item, f'description_{lang}', bilingual[f'description_{lang}'])
                changed = True
        item.tmdb_id = bilingual['tmdb_id']
    else:
        for lang in ('de', 'en'):
            candidate = bilingual[f'description_{lang}']
            if gaps[f'desc_{lang}'] and candidate and len(candidate) > 5:
                setattr(item, f'description_{lang}', candidate)
                changed = True

    if bilingual.get('original_title') and bilingual['original_title'] != item.title:
        item.title = bilingual['original_title']
        changed = True
    if gaps['desc']:
        neutral = bilingual['description_en'] or bilingual['description_de']
        if neutral and len(neutral) > 5:
            item.description = neutral
            changed = True

    if bilingual.get('vote_average'):
        item.rating = bilingual['vote_average']

    if gaps['cover'] and bilingual.get('poster_path'):
        local = download_and_save_image(
            f"{TMDB_IMAGE_PREFIX}{current_app.config['TMDB_POSTER_SIZE']}{bilingual['poster_path']}")
        if local:
            item.cover_url = local
            changed = True

    if bilingual.get('year') and not item.year:
        item.year = bilingual['year']
        changed = True

    if gaps['release_date'] and bilingual.get('release_date'):
        item.release_date = bilingual['release_date']
        changed = True

    if (force or gaps['cast']) and 'cast' in bilingual:
        item.cast = bilingual['cast']
        changed = True

    return changed


@api_bp.route('/fix_metadata/<int:id>', methods=['POST'])
@login_required
def fix_metadata_single(id):
    media = db.get_or_404(Media, id)
    if _refresh_metadata(media, force=True) is None:
        return jsonify({'status': 'error', 'message': get_text('err_no_metadata_match')})
    db.session.commit()
    return jsonify({'status': 'success', 'title': localize(media, 'title')})


@api_bp.route('/fix_metadata_bulk', methods=['POST'])
@login_required
def fix_metadata_bulk():
    data = request.get_json(silent=True) or {}
    try:
        offset = max(0, int(data.get('offset', 0)))
    except (TypeError, ValueError):
        offset = 0

    batch_size = current_app.config['METADATA_BATCH_SIZE']
    total = Media.query.count()
    items = Media.query.order_by(Media.id).offset(offset).limit(batch_size).all()

    count = sum(1 for item in items if _refresh_metadata(item) is True)
    db.session.commit()
    processed = offset + len(items)
    return jsonify({
        'status': 'success',
        'count': count,
        'processed': processed,
        'total': total,
        'done': not items or processed >= total,
    })


@api_bp.route('/api/import_batch', methods=['POST'])
@csrf.exempt
def api_import_batch():
    """Token-authenticated batch import for MediaScan."""
    settings = Settings.query.first()
    provided = (request.headers.get('Authorization') or '').removeprefix('Bearer ').strip()
    expected = (settings.import_token if settings else None) or ''
    if not expected or not secrets.compare_digest(provided.encode('utf-8'), expected.encode('utf-8')):
        _audit_log('import_batch_unauthorized')
        return jsonify({'status': 'error', 'message': 'Unauthorized'}), 401

    data = request.get_json(silent=True)
    if not isinstance(data, list):
        return jsonify({'status': 'error', 'message': 'Expected JSON array'}), 400

    created = updated = skipped = 0
    for entry in data:
        title = (entry.get('title') or '').strip()
        if not title:
            skipped += 1
            continue

        raw_type = (entry.get('type') or '').strip().lower()
        media_type = 'series' if raw_type in {'serie', 'series'} else 'movie'
        year = str(entry.get('year') or '').strip()
        season = normalize_season_value(entry.get('season')) if media_type == 'series' else ''
        entry_tmdb_id = entry.get('tmdb_id') or None

        try:
            rating_val = float(entry.get('rating') or 0.0)
        except (ValueError, TypeError):
            rating_val = 0.0

        existing = None
        if entry_tmdb_id:
            existing = Media.query.filter_by(tmdb_id=entry_tmdb_id, type=media_type).first()
        if not existing:
            existing = Media.query.filter(
                Media.type == media_type,
                Media.year == year,
                Media.season == season,
                or_(Media.title == title, Media.title_de == title, Media.title_en == title),
            ).first()

        entry_desc = entry.get('description') or ''
        title_de = (entry.get('title_de') or '').strip()
        title_en = (entry.get('title_en') or '').strip()
        description_de = (entry.get('description_de') or '').strip()
        description_en = (entry.get('description_en') or '').strip()
        resolved_tmdb_id = entry_tmdb_id
        resolved_original = (entry.get('original_title') or '').strip()
        resolved_release_date = (entry.get('release_date') or '').strip() or None
        resolved_cast = entry.get('cast') if isinstance(entry.get('cast'), str) else None

        # Only fill missing fields from TMDB; client-supplied matches stay authoritative.
        if not (resolved_tmdb_id and title_de and title_en and description_de and description_en):
            tmdb_type = 'tv' if media_type == 'series' else 'movie'
            bilingual = (fetch_tmdb_bilingual_by_id(resolved_tmdb_id, tmdb_type)
                         if resolved_tmdb_id else fetch_tmdb_bilingual(title, tmdb_type, year))
            if bilingual:
                title_de = title_de or bilingual['title_de']
                title_en = title_en or bilingual['title_en']
                description_de = description_de or bilingual['description_de']
                description_en = description_en or bilingual['description_en']
                resolved_tmdb_id = resolved_tmdb_id or bilingual['tmdb_id']
                resolved_original = resolved_original or bilingual.get('original_title') or ''
                resolved_release_date = resolved_release_date or bilingual.get('release_date')
                if resolved_cast is None and 'cast' in bilingual:
                    resolved_cast = bilingual['cast']
                if bilingual.get('vote_average') and not rating_val:
                    rating_val = bilingual['vote_average']

        title_de = title_de or title
        title_en = title_en or title
        description_de = description_de or entry_desc
        description_en = description_en or entry_desc

        if existing:
            existing.quality = entry.get('quality', existing.quality)
            existing.format = entry.get('format', existing.format)
            existing.storage_location = entry.get('storage_location', existing.storage_location)
            if season:
                existing.season = merge_season_ranges(existing.season, season)
            if 'cover_url' in entry:
                existing.cover_url = _resolve_cover(entry.get('cover_url'), existing.cover_url)
            if resolved_original:
                existing.title = resolved_original
            existing.rating = rating_val
            existing.title_de = title_de
            existing.title_en = title_en
            existing.description_de = description_de
            existing.description_en = description_en
            if resolved_tmdb_id and not existing.tmdb_id:
                existing.tmdb_id = resolved_tmdb_id
            if resolved_release_date and not existing.release_date:
                existing.release_date = resolved_release_date
            if resolved_cast is not None:
                existing.cast = resolved_cast
            if not existing.description:
                existing.description = description_en or description_de
            updated += 1
        else:
            db.session.add(Media(
                title=resolved_original or title,
                type=media_type,
                year=year,
                season=season,
                format=entry.get('format', ''),
                storage_location=entry.get('storage_location', ''),
                quality=entry.get('quality', ''),
                cover_url=_resolve_cover(entry.get('cover_url')),
                description=entry_desc or description_en or description_de,
                note='',
                rating=rating_val,
                tmdb_id=resolved_tmdb_id,
                release_date=resolved_release_date,
                title_de=title_de,
                title_en=title_en,
                description_de=description_de,
                description_en=description_en,
                cast=resolved_cast,
            ))
            created += 1

    db.session.commit()
    _audit_log('import_batch_success', created=created, updated=updated, skipped=skipped)
    return jsonify({'status': 'success', 'created': created, 'updated': updated, 'skipped': skipped})


@api_bp.route('/api/import_token', methods=['POST'])
@login_required
def api_import_token():
    data = request.get_json(silent=True) or {}
    action = data.get('action')
    current_password = data.get('current_password') or ''

    user = db.session.get(User, session.get('user_id'))
    if not user or not check_password_hash(user.password, current_password):
        _audit_log('import_token_wrong_password', action=action)
        return jsonify({'status': 'error', 'code': 'wrong_password'}), 403

    settings = get_or_create_settings()
    if action == 'generate':
        settings.import_token = secrets.token_urlsafe(32)
    elif action == 'clear':
        settings.import_token = None
    else:
        return jsonify({'status': 'error', 'message': 'Invalid action'}), 400

    db.session.commit()
    _audit_log('import_token_changed', action=action)
    return jsonify({'status': 'success', 'token': settings.import_token or '', 'action': action})


@api_bp.route('/api/trailer/<int:media_id>', methods=['GET'])
@login_required
def api_trailer(media_id):
    media = db.session.get(Media, media_id)
    if not media or not media.tmdb_id:
        return jsonify({'youtube_key': None}), 200

    if media.trailer_de is None and media.trailer_en is None:
        trailers = fetch_tmdb_trailers(media.tmdb_id, media.type)
        if trailers:
            media.trailer_de = trailers['de']
            media.trailer_en = trailers['en']
            db.session.commit()

    preferred, fallback = ((media.trailer_de, media.trailer_en) if get_locale() == 'de'
                           else (media.trailer_en, media.trailer_de))
    return jsonify({'youtube_key': preferred or fallback or None}), 200
