"""Backup safety: credentials stay off command lines; restores target a new DB."""
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
os.environ.setdefault("DATABASE_URL", "postgresql://unused:unused@localhost/unused")
os.environ.setdefault("SECRET_KEY", "unit-tests-only")
from app.services import backups


class BackupSafety(unittest.TestCase):
    def test_resume_audit_includes_missing_imports_but_not_manual_channel_tags(self):
        import sqlite3
        conn = sqlite3.connect(":memory:")
        self.addCleanup(conn.close)
        conn.executescript("""
            CREATE TABLE hr_candidates(id, vacancy_id, channel, source);
            CREATE TABLE hr_vacancies(id, work_job_id);
            CREATE TABLE hr_candidate_attachments(id, candidate_id, resume);
            INSERT INTO hr_vacancies VALUES (1, '123'), (2, NULL);
            INSERT INTO hr_candidates VALUES
              (1, 1, 'work', 'https://www.work.ua/employer/my/applicants/11/?jobId=123'),
              (2, 1, 'work', 'https://www.work.ua/employer/my/applicants/22/?jobId=123'),
              (3, 1, 'work', 'Work.ua'),
              (4, 2, 'work', 'https://www.work.ua/employer/my/applicants/44/?jobId=456');
            INSERT INTO hr_candidate_attachments VALUES (7, 1, 1), (8, 2, 0);
        """)
        self.assertEqual(backups.imported_resumes(conn.cursor(), Path("/data")),
                         {1: {Path("/data/hr-files/1/7")}, 2: set()})

    def test_storage_audit_counts_only_readable_photos_and_complete_resumes(self):
        from tempfile import TemporaryDirectory
        from PIL import Image
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            photo, broken, resume, short, missing = (root / str(i) for i in range(5))
            Image.new("RGB", (3, 3)).save(photo, "PNG")
            broken.write_bytes(b"bad photo")
            resume.write_bytes(b"full")
            short.write_bytes(b"x")
            refs = {photo: None, broken: None, resume: 4, short: 4, missing: None}
            result = backups.check_files(root, refs, {photo, broken},
                                         {1: {resume}, 2: {short}, 3: set()})
            self.assertEqual(result, dict(files=5, invalid=3, photos=2, invalid_photos=1,
                                          work_candidates=3, with_resume=1))
            self.assertEqual(short.read_bytes(), b"x")

    def test_health_log_distinguishes_archive_and_restore(self):
        row = dict(complete=True, download_verified=True, restore_tested=False,
                   missing_attachments=0, key="private-object")
        with self.assertLogs("uvicorn.error", "INFO") as logged:
            backups.log_backup_health(dict(backups=[row]))
            backups.log_backup_health(dict(backups=[dict(row,complete=False,missing_attachments=1)]))
        self.assertIn("verified=True missing=0 restore_tested=False",logged.output[0])
        self.assertIn("WARNING",logged.output[1])
        self.assertNotIn("private-object",str(logged.output))

    def test_password_is_environment_only_and_stderr_is_not_exposed(self):
        options = {"host": "localhost", "port": 5432, "dbname": "corporate", "user": "employee", "password": "sensitive-placeholder"}
        with patch.object(backups.subprocess, "run", return_value=MagicMock(returncode=0)) as run:
            backups.pg_command("pg_dump", options, "-Fc", "-f", "/tmp/unit.dump")
            args, kwargs = run.call_args
            self.assertNotIn(options["password"], str(args))
            self.assertEqual(kwargs["env"]["PGPASSWORD"], options["password"])
        with patch.object(backups.subprocess, "run", return_value=MagicMock(returncode=1, stderr=b"sensitive-placeholder")):
            with self.assertRaisesRegex(RuntimeError, "pg_dump failed") as error:
                backups.pg_command("pg_dump", options)
            self.assertNotIn(options["password"], str(error.exception))

    def test_verification_never_restores_into_working_database(self):
        options = {"host": "localhost", "port": 5432, "dbname": "corporate", "user": "employee", "password": "placeholder"}
        admin = MagicMock(); restored = MagicMock()
        restored.cursor.return_value.__enter__.return_value.fetchone.return_value = (backups.current_revision(),)
        with patch.object(backups.psycopg2, "connect", side_effect=[admin, restored]), \
             patch.object(backups, "row_counts", return_value={"users": 7}), \
             patch.object(backups, "pg_command") as command:
            backups.verify_dump(Path("/tmp/unit.dump"), {"users": 7}, options)
            target = command.call_args.args[1]["dbname"]
            self.assertTrue(target.startswith("estimate_backup_verify_"))
            self.assertNotEqual(target, options["dbname"])
            self.assertNotIn("--clean", command.call_args.args)
            restored.close.assert_called_once()

    def test_private_media_and_frozen_agreements_follow_committed_references(self):
        import tempfile
        from uuid import uuid4
        recruiter_video=uuid4()
        person, attachment, answer, document = (uuid4() for _ in range(4))
        cursor = MagicMock()
        cursor.__iter__.side_effect = [
            iter([(person, attachment, 4)]),
            iter([]),
            iter([(person, [{'id': str(answer), 'size': 5}])]),
            iter([(recruiter_video,4)]),
            iter([({'versions': [{'state': {'snapshot': {'id': str(document)}}}]},)]),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            refs = dict(backups.related_files(cursor, root))
            self.assertEqual(len(refs), 5)
            self.assertIn(root/'hr-interviews'/'questions'/str(recruiter_video),refs)
            self.assertIn(root/'hr-files'/str(person)/str(attachment), refs)
            self.assertIn(root/'hr-interviews'/str(person)/str(answer), refs)
            self.assertIn(root/'agreements'/str(document)/'final.pdf', refs)
            paths = {}
            for path, size in refs.items():
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b'x' * (size or 7))
            self.assertEqual(backups.add_related_files(paths, refs, root), 0)
            self.assertEqual(len(paths), 5)
            next(iter(refs)).write_bytes(b'')
            paths = {}
            self.assertEqual(backups.add_related_files(paths, refs, root), 1)
            self.assertEqual(len(paths), 4)

    def test_archive_verifier_requires_complete_manifest_and_bounded_reads(self):
        import hashlib
        import io
        import json
        import tarfile
        import tempfile
        payload = b'a' * (2 * 1024 * 1024 + 4)
        manifest = {'files': {'database.dump': hashlib.sha256(payload).hexdigest()}}
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / 'test.tar.gz'
            for content in [payload, payload[:-1], None]:
                with tarfile.open(archive, 'w:gz') as out:
                    for name, data in [('database.dump', content), ('manifest.json', json.dumps(manifest).encode())]:
                        if data is not None:
                            info = tarfile.TarInfo(name)
                            info.size = len(data)
                            out.addfile(info, io.BytesIO(data))
                if content == payload:
                    backups.verify_archive(archive, manifest)
                else:
                    with self.assertRaises(RuntimeError):
                        backups.verify_archive(archive, manifest)

    def test_schedule_recovers_from_corrupt_or_future_timestamp(self):
        from datetime import datetime, timezone, timedelta
        now = datetime.now(timezone.utc)
        for stamp in (None, 'invalid', (now + timedelta(hours=2)).isoformat()):
            self.assertTrue(backups.backup_due({'last_success_at': stamp}, now))
        self.assertFalse(backups.backup_due({'last_success_at': now.isoformat()}, now))
