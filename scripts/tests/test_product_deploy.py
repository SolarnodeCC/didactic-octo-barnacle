"""Tests that Product deploy can hand Wrangler arguments through OpenNext (REQ-NFR-022)."""

from __future__ import annotations

import pathlib
import re
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
SCRIPT = (REPO / "ops" / "ci" / "product-deploy.sh").read_text(encoding="utf-8")


class ProductDeployTest(unittest.TestCase):
    def test_req_nfr_022_the_dashboard_deploy_message_has_no_spaces(self) -> None:
        # OpenNext re-invokes Wrangler with shell: true, so a message with spaces becomes
        # extra arguments: "Unknown arguments: from, GitHub, Actions".
        self.assertIn('deploy_message="Deploy-${GITHUB_SHA::7}"', SCRIPT)
        self.assertNotRegex(SCRIPT, r'--message "[^"]* [^"]*"')
        self.assertRegex(SCRIPT, r'--message "\$deploy_message"')

    def test_req_nfr_022_the_secrets_file_trap_outlives_the_deploy_function(self) -> None:
        self.assertRegex(SCRIPT, r'(?m)^  secrets_file="\$\{RUNNER_TEMP:-/tmp\}/api-secrets.json"$')
        self.assertIn("trap 'rm -f \"$secrets_file\"' EXIT", SCRIPT)
        self.assertIsNone(re.search(r"from GitHub Actions", SCRIPT))

    def test_req_nfr_007_product_deploy_requires_the_staging_access_settings(self) -> None:
        self.assertIn("STAGING_ACCESS_TEAM_DOMAIN", SCRIPT)
        self.assertIn("STAGING_ACCESS_AUD", SCRIPT)
        # Both Workers verify the token: the API and the dashboard (ADR 0194).
        self.assertEqual(SCRIPT.count('--var "ACCESS_TEAM_DOMAIN:$ACCESS_TEAM_DOMAIN"'), 2)
        self.assertEqual(SCRIPT.count('--var "ACCESS_AUD:$ACCESS_AUD"'), 2)

    def test_req_nfr_007_staging_gets_no_account_mail_secret(self) -> None:
        self.assertNotIn("RESEND", SCRIPT)


if __name__ == "__main__":
    unittest.main()
