import fcntl
import hashlib
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch

import ops
import pg_backup


class BackupSafetyTests(unittest.TestCase):
    def test_candidate_rejects_published_ports_and_host_credential_mounts(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(ops, 'ROOT', Path(temp).resolve()):
            (ops.ROOT / 'release.json').write_text(json.dumps({'api_image_id': 'pinned-image'}))
            info = {'Image': 'pinned-image', 'Config': {'Labels': {'com.nexcoop.environment': 'hostinger-qa'}},
                    'NetworkSettings': {'Networks': {'nexcoop-hostinger-qa-database': {}}}}
            for bindings, mounts in [({'8080/tcp': [{'HostIp': '0.0.0.0'}]}, []), ({}, [{'Type': 'bind'}])]:
                with self.subTest(bindings=bindings, mounts=mounts):
                    info.update(HostConfig={'PortBindings': bindings}, Mounts=mounts)
                    with patch.object(ops.subprocess, 'check_output', return_value=json.dumps([info])), patch.object(ops, 'urlopen') as http:
                        with self.assertRaisesRegex(ValueError, 'credential isolation'):
                            ops.candidate_health()
                        http.assert_not_called()

    def test_retention_deletes_only_confirmed_hourly_backups(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(ops, 'ROOT', Path(temp).resolve()):
            backups = ops.ROOT / 'backups'
            backups.mkdir()
            for suffix, kind in [('11111111', 'hourly'), ('22222222', 'source')]:
                folder = backups / ('20261201T000000Z-' + suffix)
                folder.mkdir()
                for name in ['siskop.dump.cms', 'manifest.json.cms', 'checksums.json']:
                    (folder / name).write_bytes(b'ciphertext')
                (folder / 'uploaded.json').write_text(json.dumps({'kind': kind,
                    'completed_utc': (datetime.now(timezone.utc) - timedelta(days=3)).isoformat(),
                    'objects': [{'name': ops.PREFIX + kind + '/test/' + str(n)} for n in range(3)]}))
            (backups / 'unfinished').mkdir()
            ops.expire_local_backups()
            self.assertEqual({item.name for item in backups.iterdir()}, {'20261201T000000Z-22222222', 'unfinished'})

    def test_identifier_is_quoted_before_hashing(self):
        self.assertIn('public."A""; DROP SCHEMA public;--"', pg_backup.table_hash_query('A"; DROP SCHEMA public;--'))

    def test_export_requires_the_read_only_backup_identity(self):
        with self.assertRaises(ValueError):
            pg_backup.export('unused', 'siskop_staging', 'siskop_bootstrap', 'unused', 'unused', 'unused')

    def test_restore_checks_the_entire_table_set(self):
        manifest = {'application': 'siskop', 'tables': {'Tenant': {}, 'User': {}, '_prisma_migrations': {}}}
        with patch.object(pg_backup, 'query', return_value='["Tenant", "User"]') as query:
            with self.assertRaisesRegex(ValueError, 'table set'):
                pg_backup.verify('unused', 'unused', 'unused', 'unused', manifest)
            self.assertEqual(query.call_count, 1)

    def test_upload_cannot_leave_the_qa_prefix(self):
        with self.assertRaises(ValueError):
            ops.upload(Mock(), Mock(), 'contabo/hourly/forbidden')

    def test_upload_has_a_memory_budget_before_loading_data(self):
        path = Mock()
        path.is_symlink.return_value = False
        path.stat.return_value.st_size = 129 * 1024 ** 2
        with self.assertRaisesRegex(ValueError, 'budget'):
            ops.upload(Mock(), path, 'hostinger/qa/hourly/test')
        path.read_bytes.assert_not_called()

    def test_two_restore_operators_cannot_enter_together(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(ops, 'ROOT', Path(temp).resolve()):
            state = ops.ROOT / 'restore-state'
            state.mkdir()
            with (state / 'restore.lock').open('w') as lock, patch.object(ops, 'restore_locked') as restore:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                with self.assertRaises(BlockingIOError):
                    ops.restore('unused', False)
                restore.assert_not_called()

    def test_tampered_archive_is_rejected_before_database_changes(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(ops, 'ROOT', Path(temp).resolve()):
            root = ops.ROOT
            (root / 'restore-input').mkdir()
            (root / 'restore-state').mkdir()
            manifest = root / 'restore-input/manifest.json'
            manifest.write_text(json.dumps({'application': 'siskop', 'dump_sha256': hashlib.sha256(b'expected').hexdigest()}))
            with patch.object(ops, 'sql', return_value='0') as sql, patch('sys.stdin', SimpleNamespace(buffer=io.BytesIO(b'tampered'))):
                with self.assertRaisesRegex(ValueError, 'checksum mismatch'):
                    ops.restore(manifest, False)
                self.assertEqual(sql.call_count, 1)
                self.assertTrue(sql.call_args.args[0].startswith('SELECT'))

    def test_existing_qa_data_is_never_overwritten(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(ops, 'ROOT', Path(temp).resolve()):
            root = ops.ROOT
            (root / 'restore-input').mkdir()
            (root / 'restore-state').mkdir()
            manifest = root / 'restore-input/manifest.json'
            manifest.write_text(json.dumps({'application': 'siskop', 'dump_sha256': 'a' * 64}))
            with patch.object(ops, 'sql', return_value='98') as sql:
                with self.assertRaisesRegex(ValueError, 'overwrite'):
                    ops.restore(manifest, False)
                self.assertEqual(sql.call_count, 1)


if __name__ == '__main__':
    unittest.main()
