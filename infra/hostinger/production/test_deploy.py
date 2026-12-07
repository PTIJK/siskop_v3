import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import deploy


class ProductionDeployTests(unittest.TestCase):
    def test_runs_commands_from_the_release_directory(self):
        with tempfile.TemporaryDirectory() as temporary, patch.object(deploy, "ROOT", Path(temporary)):
            result = deploy.run(sys.executable, "-c", "from pathlib import Path; print(Path.cwd())")
            self.assertEqual(Path(result.strip()), Path(temporary).resolve())

    def test_probe_requires_local_authentication(self):
        for legacy_enabled in (True, False):
            with self.subTest(legacy_enabled=legacy_enabled):
                bodies = [
                    {"id": "release"},
                    {"data": {"packages": ["package"]}},
                    {"data": {"localAccounts": True, "legacyFirebase": legacy_enabled}},
                ]
                responses = [io.BytesIO(json.dumps(body).encode()) for body in bodies]
                with patch.object(deploy, "urlopen", side_effect=responses):
                    if legacy_enabled:
                        with self.assertRaisesRegex(ValueError, "native NexKop"):
                            deploy.probe("release")
                    else:
                        deploy.probe("release")
