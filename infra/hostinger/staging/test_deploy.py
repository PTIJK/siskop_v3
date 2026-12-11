import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import deploy


def payload():
    return {'version': 2, 'sha': 'a' * 40, 'run_id': '1234', 'attempt': '1', 'actor': 'operator',
            'token': 'test-only-placeholder-token', 'api_digest': 'sha256:' + 'b' * 64, 'web_digest': 'sha256:' + 'c' * 64,
            'migration_digest': 'sha256:' + 'd' * 64}


def proof():
    return {'head_sha': 'a' * 40, 'head_branch': 'staging', 'event': 'push', 'path': '.github/workflows/ci.yml',
            'status': 'in_progress', 'run_attempt': 1, 'head_repository': {'full_name': deploy.REPO},
            'actor': {'login': 'operator'}, 'created_at': datetime.now(timezone.utc).isoformat()}


class DeploymentProofTests(unittest.TestCase):
    def test_only_an_active_tested_current_staging_commit_is_accepted(self):
        with patch.object(deploy, 'get_json', side_effect=[proof(), {'jobs': [{'name': 'verify', 'conclusion': 'success'}]}, {'object': {'sha': 'a' * 40}}]):
            deploy.verify_proof(payload())

    def test_main_forks_wrong_workflows_completed_or_replayed_runs_are_rejected(self):
        for change in [{'head_branch': 'main'}, {'event': 'pull_request'}, {'path': '.github/workflows/attacker.yml'},
                       {'status': 'completed'}, {'run_attempt': 2}, {'head_repository': {'full_name': 'attacker/fork'}},
                       {'created_at': (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat()}]:
            with self.subTest(change=change), patch.object(deploy, 'get_json', return_value={**proof(), **change}) as get:
                with self.assertRaises(ValueError):
                    deploy.verify_proof(payload())
                self.assertEqual(get.call_count, 1)

    def test_failed_or_missing_ci_and_a_superseded_commit_cannot_deploy(self):
        for jobs in [[], [{'name': 'verify', 'conclusion': 'failure'}]]:
            with patch.object(deploy, 'get_json', side_effect=[proof(), {'jobs': jobs}]) as get:
                with self.assertRaisesRegex(ValueError, 'pass CI'):
                    deploy.verify_proof(payload())
                self.assertEqual(get.call_count, 2)
        with patch.object(deploy, 'get_json', side_effect=[proof(), {'jobs': [{'name': 'verify', 'conclusion': 'success'}]}, {'object': {'sha': 'd' * 40}}]):
            with self.assertRaisesRegex(ValueError, 'newer staging commit'):
                deploy.verify_proof(payload())

    def test_mutable_images_unknown_fields_and_injected_identity_are_rejected_before_network(self):
        for change in [{'api_digest': 'latest'}, {'migration_digest': 'latest'}, {'run_id': '../production'}, {'token': 'token\nHeader: injected'}, {'command': 'shell'}]:
            with self.subTest(change=change), patch.object(deploy, 'get_json') as get:
                with self.assertRaises(ValueError):
                    deploy.verify_proof({**payload(), **change})
                get.assert_not_called()


if __name__ == '__main__':
    unittest.main()
