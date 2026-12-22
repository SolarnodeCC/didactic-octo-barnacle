"""Tests that CI and a local run use the same lanes (REQ-TEST-009, ADR 0132).

These tests read the repository itself: the workflows, `ops/ci/`, the local entry points,
and the routing maps in `agent/`.
"""

from __future__ import annotations

import json
import pathlib
import re
import shutil
import subprocess
import tempfile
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

    def run_with_tools(
        self, script: str, node: str = "24", pnpm: str = "10.18.2", yaml: bool = True, missing: str = ""
    ) -> subprocess.CompletedProcess[str]:
        """Runs a script with stub tools of the given versions and nothing else on PATH."""
        with tempfile.TemporaryDirectory() as directory:
            bin_dir = pathlib.Path(directory)
            stubs = {
                "node": f'[ "$1" = --version ] && echo v{node}.0.0 || echo {node}',
                "pnpm": f"echo {pnpm}",
                "corepack": "exit 0",
                "git": "echo git version 2",
                "python3": '[ "$1" = -c ] && exit ' + ("0" if yaml else "1") + "; echo Python 3",
            }
            for name, body in stubs.items():
                if name != missing:
                    (bin_dir / name).write_text(f"#!/bin/bash\n{body}\n", encoding="utf-8")
                    (bin_dir / name).chmod(0o755)
            for name in ("bash", "sed", "dirname"):
                (bin_dir / name).symlink_to(shutil.which(name) or f"/bin/{name}")
            return subprocess.run(
                [str(bin_dir / "bash"), str(REPO / script), "no-such-lane"],
                env={"PATH": directory},
                capture_output=True,
                text=True,
                check=False,
            )

    def test_req_test_009_ac2_no_argument_runs_config_toolchain_then_e2e(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            (root / "scripts").mkdir()
            (root / "ops" / "ci").mkdir(parents=True)
            shutil.copy2(REPO / "scripts" / "ci-local.sh", root / "scripts" / "ci-local.sh")
            (root / "scripts" / "ci-doctor.sh").write_text("echo doctor\n", encoding="utf-8")
            for lane in LANES:
                (root / "ops" / "ci" / f"{lane}.sh").write_text(f"echo lane {lane}\n", encoding="utf-8")

            def lanes(*args: str) -> list[str]:
                result = subprocess.run(
                    ["bash", str(root / "scripts" / "ci-local.sh"), *args],
                    check=True, capture_output=True, text=True,
                )
                return result.stdout.splitlines()[:-1]

            self.assertEqual(lanes(), ["doctor", "lane config", "lane toolchain", "lane e2e"])
            self.assertEqual(lanes("fast"), ["doctor", "lane fast"])

    def test_req_test_009_ac3_the_doctor_passes_with_the_right_tools(self) -> None:
        result = self.run_with_tools("scripts/ci-doctor.sh")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_req_test_009_ac3_the_doctor_reports_a_missing_or_wrong_tool(self) -> None:
        for options, message in (
            ({"node": "22"}, "Node 24 is required"),
            ({"pnpm": "9.0.0"}, "corepack prepare pnpm@10.18.2"),
            ({"yaml": False}, "pip install -r scripts/requirements.txt"),
            ({"missing": "python3"}, "miss python3"),
            ({"missing": "node"}, "miss node"),
        ):
            result = self.run_with_tools("scripts/ci-doctor.sh", **options)
            self.assertEqual(result.returncode, 1, options)
            self.assertIn(message, result.stdout, options)

    def test_req_test_009_ac3_a_wrong_tool_stops_ci_local_before_a_lane(self) -> None:
        result = self.run_with_tools("scripts/ci-local.sh", node="22")
        self.assertEqual(result.returncode, 1)
        self.assertIn("ci-doctor: install or fix", result.stderr)
        self.assertNotIn("unknown lane", result.stderr)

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
