from app import create_app
from app.models import check_db_schema

application = create_app()

if __name__ == '__main__':
    with application.app_context():
        check_db_schema()

    host = application.config.get('HOST', '0.0.0.0')
    port = application.config.get('PORT', 5000)
    version = application.config.get('APP_VERSION', '')

    # Prefer waitress: application.run() starts Werkzeug's development server,
    # which is explicitly not meant to be exposed as a long-running service.
    try:
        from waitress import serve
    except ImportError:
        print("WARNING: waitress is not installed — falling back to the Flask "
              "development server. Install it with: pip install waitress")
        application.run(host=host, port=port, debug=False)
    else:
        print(f"MediaDex {version} serving on http://{host}:{port}")
        serve(application, host=host, port=port, threads=8, ident=f"MediaDex/{version}")
