"""Prepare a private, portable application and PostGIS transfer snapshot."""
from collections import Counter
from copy import deepcopy
import gzip
import hashlib
import json
from pathlib import Path
import sqlite3
from zipfile import ZIP_DEFLATED, ZipFile

from django.apps import apps
from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import connections, transaction
from django.utils import timezone


GIS_TABLES = ("barangays", "puroks", "diseases", "disease_cases")
EXCLUDED = ("contenttypes", "auth.permission", "sessions.session")


class Command(BaseCommand):
    help = "Export local records, GIS CSVs and attachments into ignored private-data; never uploads or modifies records."

    def add_arguments(self, parser):
        parser.add_argument("--output", help="An unused directory inside the project's private-data folder.")

    def handle(self, *args, **options):
        private_root = (settings.BASE_DIR.parent / "private-data").resolve()
        directory = (Path(options["output"]).resolve() if options.get("output") else
                     private_root / f"supabase-transfer-{timezone.localtime():%Y%m%d-%H%M%S}")
        if not directory.is_relative_to(private_root) or directory.exists():
            raise CommandError("Choose an unused directory inside private-data. Existing exports will not be overwritten.")
        if "gis" not in connections:
            raise CommandError("Configure the source GIS database before exporting.")
        directory.mkdir(parents=True)
        manifest = {"created_at": timezone.now().isoformat(), "target_project": "MediCENA",
                    "status": "prepared_locally", "uploaded": False,
                    "application": {}, "gis": {}, "files": {},
                    "notes": ["Database IDs and existing password hashes are retained.",
                              "Django permissions/content types are recreated by migrations; active browser sessions are omitted.",
                              "Generated disease history retains its internal-validation provenance.",
                              "This export does not send notifications, change inventory, or alter source records."]}
        source_alias = "default"
        source = connections["default"]
        source.ensure_connection()
        if source.vendor == "sqlite":
            snapshot = directory / "application-snapshot.sqlite3"
            with sqlite3.connect(snapshot) as destination:
                source.connection.backup(destination)
            source_alias = "supabase_export_source"
            configuration = deepcopy(source.settings_dict)
            configuration["NAME"] = snapshot
            connections.databases[source_alias] = configuration
        try:
            models = [model for model in apps.get_models() if model._meta.managed and not model._meta.proxy
                      and model._meta.app_label != "contenttypes"
                      and model._meta.label_lower not in {"auth.permission", "sessions.session"}]
            manifest["application"] = {model._meta.label_lower: model.objects.using(source_alias).count() for model in models}
            fixture = directory / "application.json.gz"
            call_command("dumpdata", *(model._meta.label_lower for model in models),
                         database=source_alias, use_natural_foreign_keys=True,
                         exclude=list(EXCLUDED), output=str(fixture), verbosity=0)
            with gzip.open(fixture, "rt", encoding="utf-8") as handle:
                exported = Counter(row["model"] for row in json.load(handle))
            if any(exported[model] != count for model, count in manifest["application"].items()):
                raise CommandError("Application snapshot counts did not match the serialized fixture.")
        finally:
            if source_alias != "default":
                connections[source_alias].close()

        gis = connections["gis"]
        with transaction.atomic(using="gis"), gis.cursor() as cursor:
            cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            cursor.execute("SELECT current_schema()")
            schema = cursor.fetchone()[0]
            for table in GIS_TABLES:
                cursor.execute("""SELECT a.attname,format_type(a.atttypid,a.atttypmod),NOT a.attnotnull,
                    pg_get_expr(d.adbin,d.adrelid),t.typname
                    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
                    JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_type t ON t.oid=a.atttypid
                    LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
                    WHERE n.nspname=%s AND c.relname=%s AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum""", [schema, table])
                columns = [{"name": name, "type": kind, "nullable": nullable, "default": default, "geometry": udt == "geometry"}
                           for name, kind, nullable, default, udt in cursor.fetchall()]
                if not columns:
                    raise CommandError(f"The GIS source table {table} is missing.")
                quote = gis.ops.quote_name
                qualified = f"{quote(schema)}.{quote(table)}"
                cursor.execute(f"SELECT COUNT(*) FROM {qualified}")
                count = cursor.fetchone()[0]
                selected = ",".join(f"ST_AsEWKT({quote(column['name'])}) AS {quote(column['name'])}"
                                    if column["geometry"] else quote(column["name"]) for column in columns)
                statement = f"COPY (SELECT {selected} FROM {qualified}) TO STDOUT WITH (FORMAT CSV, HEADER TRUE)"
                output = directory / f"{table}.csv.gz"
                raw = gis.connection.cursor()
                try:
                    if hasattr(raw, "copy_expert"):
                        with gzip.open(output, "wt", encoding="utf-8", newline="") as handle:
                            raw.copy_expert(statement, handle)
                    else:
                        with gzip.open(output, "wb") as handle, raw.copy(statement) as copy:
                            for chunk in copy:
                                handle.write(bytes(chunk))
                finally:
                    raw.close()
                cursor.execute("""SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
                    JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
                    WHERE n.nspname=%s AND t.relname=%s ORDER BY c.contype,c.conname""", [schema, table])
                manifest["gis"][table] = {"rows": count, "columns": columns,
                                         "constraints": [item[0] for item in cursor.fetchall()]}
                self.stdout.write(f"Exported {table}: {count:,} rows.")

        attachments = 0
        with ZipFile(directory / "attachments.zip", "w", compression=ZIP_DEFLATED) as archive:
            for label, root in (("media", settings.MEDIA_ROOT), ("private_media", settings.PRIVATE_MEDIA_ROOT)):
                root = Path(root).resolve()
                if not root.is_dir():
                    continue
                for path in root.rglob("*"):
                    if path.is_file() and path.resolve().is_relative_to(root):
                        archive.write(path, str(Path(label) / path.relative_to(root)))
                        attachments += 1
        manifest["attachment_files"] = attachments
        for path in sorted(directory.iterdir()):
            digest = hashlib.sha256()
            with path.open("rb") as handle:
                for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                    digest.update(chunk)
            manifest["files"][path.name] = {"bytes": path.stat().st_size, "sha256": digest.hexdigest()}
        (directory / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        self.stdout.write(self.style.SUCCESS(f"Prepared private transfer bundle: {directory}"))
        self.stdout.write("No data has been uploaded. Confirm the Supabase target connection before restoring.")
