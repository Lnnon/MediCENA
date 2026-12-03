# MediCENA backend

## Starting the local/LAN system

From the project root, run `powershell -ExecutionPolicy Bypass -File .\Start-MediCENA.ps1`.
The launcher checks the API, starts Django and Vite as needed, and displays this computer's current LAN URLs.
Keep the launcher running; Ctrl+C stops only the services it started. Logs are in `.local/`.
The launcher disables Django auto-reload so it can stop its own backend cleanly; restart it after backend code edits.

Open `http://localhost:5173` on this computer, or the displayed `http://<current-LAN-IP>:5173`
on another device on the same network. The browser uses `/api/` and `/media/` on that address;
Vite forwards them to Django locally on port 8000. A phone does not connect to its own localhost.
The proxy preserves the browser's Host, so uploaded-file links and development password-reset links
use the same accessible hostname and port. An explicit `DJANGO_FRONTEND_URL` still takes priority.

When Wi-Fi/DHCP changes the computer's IP, restart the launcher/backend and use the new displayed URL.
No source-code IP edit is needed. An old numeric IP/bookmark does not redirect automatically;
a stable LAN hostname/DNS record is needed for an address that remains the same.
If other devices cannot connect, check that they share the network and Windows allows Node on the private network.

For manual startup, keep both terminals running: `python manage.py runserver 127.0.0.1:8000`
in `backend`, and `npm run dev` in `frontend`. `ECONNREFUSED 127.0.0.1:8000` means Vite cannot
connect to that backend; starting the frontend alone does not start Django.

For a production deployment, set explicit `DJANGO_ALLOWED_HOSTS`, `DJANGO_CORS_ALLOWED_ORIGINS`
and the public HTTPS `DJANGO_FRONTEND_URL`. Route `/api/` and `/media/` through the site's reverse proxy,
or set `VITE_API_BASE_URL` for a separately hosted backend. The development launcher is for local/LAN use.

The backend uses one Django app, `core`, with files grouped by responsibility and feature.

```text
backend/
├── manage.py
├── requirements.txt
├── pytest.ini
├── db.sqlite3               Local SQLite database (when configured)
├── backups/                 Previous database snapshots, kept locally
├── mediflow/                 Django settings and application entry points
└── core/
    ├── models/              Database models
    │   ├── accounts.py      Users, staff profiles, registration and verification
    │   ├── facilities.py    Health facilities
    │   ├── patients.py      Patient profiles
    │   ├── referrals.py     Referrals, consultations, vital signs and prescriptions
    │   ├── medicines.py     Catalog, inventory, requests and distribution
    │   ├── notifications.py Notifications, preferences and SMS delivery records
    │   ├── analytics.py     Analytics imports, stock alerts and surveillance records
    │   └── gis.py           Disease cases and geographic boundaries
    ├── serializers/         API validation and response serializers by feature
    ├── views/               API handlers by feature; shared mixins live here too
    ├── services/            Stock operations, notifications, email, SMS and GIS sync
    ├── queries/             Reusable clinical and GIS queries
    ├── analytics/           Forecast calculations, descriptive summaries and surveillance
    ├── data/                Address reference data and the medicine catalog JSON/loader
    ├── tests/               Regression tests grouped by feature
    ├── management/commands/ Django management commands
    ├── migrations/          Existing numbered database migrations
    ├── urls.py              API routes and router registrations
    ├── permissions.py       Shared role and access rules
    ├── exceptions.py        Shared application exceptions
    ├── admin.py             Django admin registrations
    └── apps.py              Django app configuration
```

## Finding and adding code

- Put database fields and relationships in the matching `models/` file. Export new models from `models/__init__.py` so Django discovers them.
- Put reusable serializers in `serializers/` and API handlers in `views/`. Register routes in `core/urls.py`.
- Put reusable operations in `services/`, query builders in `queries/`, and analytics calculations in `analytics/`.
- Add regression tests to `core/tests/test_<feature>.py`.
- Keep catalog data beside its loader in `core/data/`.

Examples of imports:

```python
from core.models import User, PatientProfile, MedicineInventory
from core.serializers import PatientProfileSerializer
from core.services.medicine_stock import decrement_stock
from core.analytics.forecast_service import build_forecast_analysis
```

The `core.models`, `core.serializers` and `core.views` packages declare their public exports explicitly. Internal imports point to the modules that own each implementation. When mocking an operation in a test, patch the module that uses it, such as `core.serializers.medicines.decrement_stock`.

## Local checks

Run these from the `backend` folder using the project's Python environment:

```powershell
python manage.py check --settings=mediflow.test_settings
python manage.py makemigrations core --check --dry-run --settings=mediflow.test_settings
python manage.py test core --noinput --settings=mediflow.test_settings
```

`mediflow.test_settings` uses an isolated, in-memory SQLite database. The optional Supabase connection checks remain in `backend/tests/test_supabase.py` and require explicitly configured connection variables.

## Preparing records for Supabase

Production (`DJANGO_DEBUG=False`) stores patient prescription uploads and private receipt proofs in `core_storedupload` so files survive Render restarts. Apply migration `0053_persistent_uploads` before deploying this version. Local development continues to use `media/` and `private_media/`; set `DATABASE_UPLOADS_ENABLED` explicitly only when changing storage modes. Migrating existing file paths also requires copying their bytes into persistent storage. Prescription previews use signed links that expire after 15 minutes; refresh the record to obtain a new link. Receipt proofs keep their existing authenticated download endpoint. No database connection credentials are exposed to the frontend.

On Supabase, migration 0053 also enables row-level security and revokes `anon`/`authenticated` access to Django-managed application tables. Django connects using the privileged server database account and continues to enforce its role permissions. The Supabase browser Data API is not used for clinical records. Do not distribute a server database URI to browsers.

Migration 0054 applies the same restriction to the imported GIS tables and Django migration metadata when they exist in that database. Apply it after importing GIS tables if provisioning a fresh database. GIS data is read through the Django API; browser database roles receive no direct access.

Hosted forecasts can explicitly opt into already validated internal history through the latest `AnalyticsPlanningPolicy.allow_internal_validation_forecasts` (default `False`, migration 0055). Record the authorization reason in a new policy revision and retain existing numeric planning values. This enables disease estimates and internal consumption history with `DEBUG=False`; it does not mark generated observations as official CHO reports, accept altered/unreviewed series, or enable official advisories. Normal stock-policy edits retain this opt-in. Append a new policy revision with the flag disabled to return to official-report-only forecasting.

Run `python manage.py export_supabase_bundle` from `backend` to create a private transfer bundle under `private-data/supabase-transfer-<timestamp>/`. It contains a consistent SQLite application snapshot, a portable Django fixture, PostGIS CSV files with EWKT geometry, uploaded attachments, row counts, and SHA-256 checksums. Existing account IDs, password hashes, clinical relationships, and generated-history provenance are retained. Content types and permissions are recreated by Django migrations; browser sessions are excluded. The command only reads source data and does not upload or overwrite remote records.

Before restoring, identify the intended Supabase project and inspect its existing schemas and records. Keep the PostgreSQL connection URI in an ignored environment file; never commit database exports, credentials, or uploads. Use a direct database connection, or the session pooler on an IPv4-only network. Supabase's connection modes are documented at https://supabase.com/docs/guides/database/connecting-to-postgres. Apply the Django migrations, restore application fixtures, import the GIS tables with PostGIS enabled, reset ID sequences, and verify counts and foreign keys before changing the application's active database connection. Keep Django and GIS records in private schemas or enable restrictive row-level security before exposing any tables through the Data API. Django authentication records remain Django accounts; they are not automatically converted to Supabase Auth users.

This folder refactor preserves the Django app label `core`, model names, table names, migration history and API URLs. It does not require a database migration. Local `.env` files, the working database, uploads and Python environments stay in their existing locations. Previous `db.before_*.sqlite3` snapshots are grouped in `backend/backups/`; their contents are unchanged. Database files remain excluded from Git.
