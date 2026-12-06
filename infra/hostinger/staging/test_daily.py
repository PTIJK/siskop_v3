import copy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from daily import check_result


class DailyResultTests(unittest.TestCase):
    def test_nested_billing_failures_are_not_reported_as_success(self):
        good = {'billing': {'purge': {'failed': 0}}, 'savingsInterest': {'failed': 0},
                'loanKol': {'failed': 0}, 'chargeGeneration': {'failed': 0}}
        check_result(good)
        for key in ['billing', 'chargeGeneration']:
            bad = copy.deepcopy(good)
            if key == 'billing':
                bad[key]['purge']['failed'] = 1
            else:
                bad[key]['failed'] = 1
            with self.assertRaisesRegex(ValueError, 'retry'):
                check_result(bad)
        with self.assertRaisesRegex(ValueError, 'Unexpected'):
            check_result({})
