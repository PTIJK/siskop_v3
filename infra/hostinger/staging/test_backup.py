import fcntl
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parent))
import host


class BackupCoordinationTests(unittest.TestCase):
    def test_scheduled_backup_cannot_race_a_deployment(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(host, 'ROOT', Path(temp)):
            (host.ROOT / 'state').mkdir()
            with (host.ROOT / 'state/deploy.lock').open('w') as lock, patch.object(host, 'snapshot_backup') as snapshot:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                with self.assertRaises(BlockingIOError):
                    host.backup()
                snapshot.assert_not_called()
                host.backup(inside_deployment=True)
                snapshot.assert_called_once()

    def test_failed_export_always_resumes_the_staging_api(self):
        info = [{'Config': {'Labels': {'com.docker.compose.project': host.PROJECT}}, 'State': {'Running': True, 'Paused': False}}]
        with tempfile.TemporaryDirectory() as temp, patch.object(host, 'ROOT', Path(temp)), patch.object(host.subprocess, 'run', return_value=SimpleNamespace(returncode=0, stdout=json.dumps(info))), patch.object(host, 'password', return_value='unused'), patch.object(host, 'export', side_effect=RuntimeError('snapshot failed')), patch.object(host, 'run') as command:
            with self.assertRaisesRegex(RuntimeError, 'snapshot failed'):
                host.snapshot_backup()
            self.assertEqual(command.call_args_list[0].args[0], ['docker','pause','nexcoop-staging-api'])
            self.assertEqual(command.call_args_list[-1].args[0], ['docker','unpause','nexcoop-staging-api'])
            self.assertFalse((host.ROOT / 'state/last-backup.json').exists())
