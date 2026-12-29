"""Tests that Product deploy can hand Wrangler arguments through OpenNext (REQ-NFR-022)."""

from __future__ import annotations

import pathlib
import re
import subprocess
import unittest

import yaml

REPO = pathlib.Path(__file__).resolve().parents[2]
WORKFLOWS = REPO / ".github" / "workflows"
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

    def test_req_nfr_021_no_deploy_prints_an_email_address(self) -> None:
        sources = {path.name: path.read_text(encoding="utf-8") for path in WORKFLOWS.glob("*.yml")}
        sources["product-deploy.sh"] = SCRIPT
        listings = 0
        for name, text in sources.items():
            for line in text.splitlines():
                if "wrangler deployments list" in line:
                    listings += 1
                    # Wrangler prints the address of the token's owner on the Author lines.
                    self.assertTrue(line.endswith("| sed '/^Author:/d'"), f"{name}: {line}")
                # GitHub masks a secret in the log and prints a variable.
                for match in re.finditer(r"vars\.(\w*EMAIL\w*)", line):
                    self.assertIn(f"secrets.{match[1]} || {match[0]}", line, name)
        self.assertEqual(listings, 5)


class ProductionOffTest(unittest.TestCase):
    def test_req_nfr_020_production_is_off_unless_the_variable_is_set(self) -> None:
        guard = "vars.PRODUCTION_ENABLED == 'true'"
        deploy = yaml.safe_load((WORKFLOWS / "production-deploy.yml").read_text(encoding="utf-8"))
        self.assertIn(f"&& {guard}", deploy["jobs"]["deploy"]["if"])
        release = yaml.safe_load((WORKFLOWS / "production-release.yml").read_text(encoding="utf-8"))
        self.assertIn(f"&& {guard} &&", release["jobs"]["dispatch"]["if"])
        # YAML reads the key `on` as true. No schedule while production is off (ADR 0202).
        self.assertEqual(list(release[True]), ["workflow_dispatch"])


class ProductionDeployInputTest(unittest.TestCase):
    def test_req_nfr_020_production_deploy_refuses_an_input_that_is_no_full_sha(self) -> None:
        text = (WORKFLOWS / "production-deploy.yml").read_text(encoding="utf-8")
        steps = yaml.safe_load(text)["jobs"]["deploy"]["steps"]
        # The first step, so a wrong input fails before the checkout.
        script = steps[0]["run"]
        for value, code in {
            "a" * 40: 0,
            "sha": 1,
            "main": 1,
            "a" * 7: 1,
            "a" * 40 + "\nmain": 1,
            "": 1,
        }.items():
            done = subprocess.run(
                ["bash", "-e", "-c", script], env={"SHA": value}, capture_output=True, check=False
            )
            self.assertEqual(done.returncode, code, value)


if __name__ == "__main__":
    unittest.main()
