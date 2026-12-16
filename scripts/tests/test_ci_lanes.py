"""Tests that CI and a local run use the same lanes (REQ-TEST-009, ADR 0132).

These tests read the repository itself: the workflows, `ops/ci/`, the local entry points,
and the routing maps in `agent/`.
"""

from __future__ import annotations

import json
import pathlib
import re
import subprocess
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
LANES = ("fast", "config", "toolchain", "e2e")


def read(relative: str) -> str:
    return (REPO / relative).read_text(encoding="utf-8")


def repository_files() -> list[str]:
    """Every file git tracks or would track (untracked files that are not ignored)."""
    output = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
        cwd=REPO,
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return sorted(set(output.splitlines()))


def routed(path: str, routes: dict[str, object]) -> bool:
    return path in routes or any(
        route.endswith("/") and path.startswith(route) for route in routes
    )


class CiLanesTest(unittest.TestCase):
    def test_req_test_009_every_lane_is_a_script_in_ops_ci(self) -> None:
        for lane in LANES:
            self.assertTrue((REPO / "ops" / "ci" / f"{lane}.sh").is_file(), lane)
        self.assertIn("fast | config | toolchain | e2e)", read("scripts/ci-local.sh"))

    def test_req_test_009_the_required_checks_run_their_lane(self) -> None:
        self.assertIn("run: bash ops/ci/config.sh", read(".github/workflows/config.yml"))
        self.assertIn("run: bash ops/ci/toolchain.sh", read(".github/workflows/ci.yml"))
        self.assertIn("run: bash ops/ci/e2e.sh", read(".github/workflows/ci.yml"))

    def test_req_test_009_the_local_entry_points_run_the_same_lanes(self) -> None:
        scripts = json.loads(read("package.json"))["scripts"]
        self.assertEqual(scripts["check"], "bash scripts/ci-local.sh")
        self.assertEqual(scripts["check:fast"], "bash scripts/ci-local.sh fast")
        makefile = read("Makefile")
        self.assertRegex(makefile, r"(?m)^check:\n\tbash scripts/ci-local\.sh$")
        self.assertRegex(makefile, r"(?m)^check-fast:\n\tbash scripts/ci-local\.sh fast$")
        self.assertIn("ops/ci/fast.sh", read("ops/git-hooks/pre-push"))

    def test_req_test_009_every_repository_file_has_an_owner_and_a_proof_route(self) -> None:
        owners = json.loads(read("agent/owner-map.json"))["owners"]
        tests = json.loads(read("agent/test-map.json"))["tests"]
        for path in repository_files():
            self.assertTrue(routed(path, owners), f"{path}: add a route to agent/owner-map.json")
            self.assertTrue(routed(path, tests), f"{path}: add a route to agent/test-map.json")

    def test_req_test_009_every_route_names_a_path_that_exists(self) -> None:
        for name, key in (("owner-map", "owners"), ("test-map", "tests")):
            for route in json.loads(read(f"agent/{name}.json"))[key]:
                self.assertTrue((REPO / route).exists(), f"agent/{name}.json: {route} does not exist")

    def test_req_test_009_every_proof_route_has_a_command_and_a_purpose(self) -> None:
        for route, proof in json.loads(read("agent/test-map.json"))["tests"].items():
            self.assertTrue(proof.get("command", "").strip(), route)
            self.assertTrue(proof.get("purpose", "").strip(), route)
            self.assertIsNone(re.search(r"secrets?\.|\$\{\{", proof["command"]), route)


if __name__ == "__main__":
    unittest.main()
