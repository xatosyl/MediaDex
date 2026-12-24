import datetime
from sqlalchemy import func, text
from app import db


class User(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(150), unique=True, nullable=False)
    password = db.Column(db.String(150), nullable=False)


class Settings(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    tmdb_api_key = db.Column(db.String(100), nullable=True)
    import_token = db.Column(db.String(64), nullable=True)


class Media(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    title = db.Column(db.String(200), nullable=False, index=True)
    type = db.Column(db.String(50), index=True)
    format = db.Column(db.String(50), index=True)
    storage_location = db.Column(db.String(100), index=True)
    quality = db.Column(db.String(200))
    season = db.Column(db.String(50))
    cover_url = db.Column(db.String(500))
    description = db.Column(db.Text)
    year = db.Column(db.String(10))
    note = db.Column(db.String(500))
    rating = db.Column(db.Float, default=0.0)
    date_added = db.Column(db.DateTime, default=datetime.datetime.now, index=True)
    tmdb_id = db.Column(db.Integer, index=True, nullable=True)
    title_de = db.Column(db.String(200), nullable=True)
    title_en = db.Column(db.String(200), nullable=True)
    description_de = db.Column(db.Text, nullable=True)
    description_en = db.Column(db.Text, nullable=True)
    release_date = db.Column(db.String(10), nullable=True)
    # YouTube keys cached per language: NULL = not checked, '' = no trailer found.
    trailer_de = db.Column(db.String(20), nullable=True)
    trailer_en = db.Column(db.String(20), nullable=True)
    # Comma-separated top billed actors: NULL = not checked, '' = none listed.
    cast = db.Column(db.Text, nullable=True)


def get_or_create_settings():
    """Return the settings row, creating one if missing (e.g. after DB restore)."""
    settings = Settings.query.first()
    if settings is None:
        settings = Settings()
        db.session.add(settings)
        db.session.commit()
    return settings


def library_stats():
    counts = dict(db.session.query(Media.type, func.count()).group_by(Media.type).all())
    return {
        'total': sum(counts.values()),
        'movies': counts.get('movie', 0),
        'series': counts.get('series', 0),
    }


MEDIA_COLUMNS = [
    ('rating', 'FLOAT DEFAULT 0.0'),
    ('release_date', 'VARCHAR(10)'),
    ('tmdb_id', 'INTEGER'),
    ('title_de', 'VARCHAR(200)'),
    ('title_en', 'VARCHAR(200)'),
    ('description_de', 'TEXT'),
    ('description_en', 'TEXT'),
    ('trailer_de', 'VARCHAR(20)'),
    ('trailer_en', 'VARCHAR(20)'),
    ('cast', 'TEXT'),
]

MEDIA_INDEXES = [
    ('ix_media_title', 'title'),
    ('ix_media_type', 'type'),
    ('ix_media_format', 'format'),
    ('ix_media_storage_location', 'storage_location'),
    ('ix_media_date_added', 'date_added'),
    ('ix_media_tmdb_id', 'tmdb_id'),
]


def check_db_schema():
    """Idempotently migrate an existing SQLite database to the current schema."""
    inspector = db.inspect(db.engine)
    tables = inspector.get_table_names()

    with db.engine.connect() as conn:
        if 'settings' in tables:
            settings_columns = [c['name'] for c in inspector.get_columns('settings')]
            if 'import_token' not in settings_columns:
                print("Migration: Adding 'import_token' column to settings...")
                conn.execute(text('ALTER TABLE settings ADD COLUMN import_token VARCHAR(64)'))

        if 'media' in tables:
            columns = [c['name'] for c in inspector.get_columns('media')]
            for name, definition in MEDIA_COLUMNS:
                if name not in columns:
                    print(f"Migration: Adding '{name}' column...")
                    conn.execute(text(f'ALTER TABLE media ADD COLUMN {name} {definition}'))

            indexes = [i['name'] for i in inspector.get_indexes('media')]
            for name, column in MEDIA_INDEXES:
                if name not in indexes:
                    print(f"Migration: Adding index for '{column}'...")
                    conn.execute(text(f'CREATE INDEX IF NOT EXISTS {name} ON media ({column})'))

            legacy_types = conn.execute(
                text("SELECT COUNT(*) FROM media WHERE type IN ('Film', 'Serie')")
            ).scalar()
            if legacy_types:
                print("Migration: Renaming type values 'Film'->'movie', 'Serie'->'series'...")
                conn.execute(text("UPDATE media SET type='movie' WHERE type='Film'"))
                conn.execute(text("UPDATE media SET type='series' WHERE type='Serie'"))

            for column in ('year', 'season'):
                conn.execute(text(f"UPDATE media SET {column} = '' WHERE {column} = 'None'"))

            for field in ('title', 'description'):
                for lang in ('de', 'en'):
                    conn.execute(text(
                        f'UPDATE media SET {field}_{lang} = {field} '
                        f'WHERE {field}_{lang} IS NULL AND {field} IS NOT NULL'
                    ))

        conn.commit()
