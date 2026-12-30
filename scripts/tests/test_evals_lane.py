"""Tests of the manual benchmark round of ops/ci/evals.sh (REQ-TEST-004, REQ-NFR-006, ADR 0187).

The lane runs on a stubbed `pnpm` and a `node` that prints the benchmark command instead of
running it, so no test builds a package or calls a model (REQ-TEST-003).
"""

from __future__ import annotations

import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

import yaml

REPO = pathlib.Path(__file__).resolve().parents[2]
MODEL = "@cf/example/model"
PLAN = {
    "PriceTable": "infrastructure/cloudflare/prices/2026-12-22.json",
    "Evals": [
        {"Step": step, "Model": MODEL, "PromptVersion": f"{step}@1", "Runnable": True}
        for step in ("triage", "startup-generator")
    ],
}


class EvalsLaneTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.dir = pathlib.Path(directory.name)
        self.plan = self.dir / "plan.json"
        self.plan.write_text(json.dumps(PLAN), encoding="utf-8")
        stubs = self.dir / "bin"
        stubs.mkdir()
        node = shutil.which("node")
        self.stub(stubs / "pnpm", f'case "$*" in *eval-plan*) cat "{self.plan}" ;; esac\n')
        self.stub(
            stubs / "node",
            f'case "$1" in *benchmark/cli.js) echo "BENCHMARK $*" ;; *) exec "{node}" "$@" ;; esac\n',
        )
        self.env = {
            **os.environ,
            "PATH": f"{stubs}{os.pathsep}{os.environ['PATH']}",
            "CLOUDFLARE_ACCOUNT_ID": "stub",
            "CLOUDFLARE_API_TOKEN": "stub",
        }
        for name in ("GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY", "EVAL_MODELS", "EVAL_INJECTION"):
            self.env.pop(name, None)

    def stub(self, path: pathlib.Path, body: str) -> None:
        path.write_text(f"#!/usr/bin/env bash\n{body}", encoding="utf-8")
        path.chmod(0o755)

    def lane(self, *args: str, **env: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["bash", "ops/ci/evals.sh", *args],
            cwd=REPO,
            env={**self.env, **env},
            capture_output=True,
            text=True,
            check=False,
        )

    def benchmark(self, **env: str) -> str:
        result = self.lane("step", str(self.plan), "startup-generator", str(self.dir / "out"), **env)
        self.assertEqual(result.returncode, 0, result.stderr)
        return next(line for line in result.stdout.splitlines() if line.startswith("BENCHMARK "))

    def test_req_test_004_a_pull_request_eval_gates_the_configured_model(self) -> None:
        command = self.benchmark()
        self.assertIn(f"--step startup-generator --models {MODEL} --gate", command)
        self.assertNotIn("--injection", command)

    def test_req_test_004_a_candidate_round_uses_the_defaults_without_a_gate(self) -> None:
        command = self.benchmark(EVAL_MODELS="candidates")
        self.assertNotIn("--models", command)
        self.assertNotIn("--gate", command.split())

    def test_req_nfr_006_an_injection_round_gates_the_configured_model(self) -> None:
        command = self.benchmark(EVAL_INJECTION="true")
        self.assertIn(f"--models {MODEL} --gate --injection", command)

    def test_req_test_004_an_unknown_option_is_refused(self) -> None:
        for env in ({"EVAL_MODELS": "other"}, {"EVAL_INJECTION": "yes"}):
            result = self.lane("step", str(self.plan), "triage", str(self.dir / "out"), **env)
            self.assertEqual(result.returncode, 2, env)
            self.assertNotIn("BENCHMARK", result.stdout)

    def plan_steps(self, gh: str, **env: str) -> list[str]:
        """Plans HEAD against itself; the stubbed planner answers with PLAN and fingerprints."""
        plan = json.loads(json.dumps(PLAN))
        for number, entry in enumerate(plan["Evals"]):
            entry["Fingerprint"] = f"f{number}"
        self.plan.write_text(json.dumps(plan), encoding="utf-8")
        self.stub(self.dir / "bin" / "gh", gh)
        output = self.dir / "output"
        output.write_text("", encoding="utf-8")
        result = self.lane(
            "plan",
            "HEAD",
            str(self.dir / "made.json"),
            GITHUB_OUTPUT=str(output),
            GITHUB_REPOSITORY="example/repo",
            **env,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        lines = dict(line.split("=", 1) for line in output.read_text().splitlines())
        steps = json.loads(lines["steps"])
        self.assertEqual(lines["runnable"], "true" if steps else "false")
        return steps

    def test_req_test_004_a_pass_on_the_same_inputs_is_not_repeated(self) -> None:
        both = ["triage", "startup-generator"]
        one = 'case "$*" in *name=eval-pass-triage-f0*) echo 1 ;; *) echo 0 ;; esac\n'
        self.assertEqual(self.plan_steps(one, EVAL_REUSE="true"), ["startup-generator"])
        self.assertEqual(self.plan_steps("echo 1\n", EVAL_REUSE="true"), [])
        # A failed lookup, an odd answer, and a run without reuse all run the evals.
        self.assertEqual(self.plan_steps("exit 1\n", EVAL_REUSE="true"), both)
        self.assertEqual(self.plan_steps("echo '{}'\n", EVAL_REUSE="true"), both)
        self.assertEqual(self.plan_steps("echo 1\n"), both)

    def test_req_test_004_only_a_gated_pass_is_recorded(self) -> None:
        plan = json.loads(json.dumps(PLAN))
        plan["Evals"][1]["Fingerprint"] = "abc"
        self.plan.write_text(json.dumps(plan), encoding="utf-8")
        output = self.dir / "output"
        for env, expected in (
            ({}, "pass=eval-pass-startup-generator-abc\n"),
            ({"EVAL_MODELS": "candidates"}, ""),
            ({"EVAL_INJECTION": "true"}, ""),
        ):
            output.write_text("", encoding="utf-8")
            self.benchmark(GITHUB_OUTPUT=str(output), **env)
            self.assertEqual(output.read_text(), expected, env)

    def test_req_test_004_a_round_plans_one_step_or_every_step(self) -> None:
        output = self.dir / "output"
        for name, steps in (("triage", ["triage"]), ("every", ["triage", "startup-generator"])):
            output.write_text("", encoding="utf-8")
            result = self.lane(
                "plan-round", name, str(self.dir / "round.json"), GITHUB_OUTPUT=str(output)
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(output.read_text(encoding="utf-8"), f"steps={json.dumps(steps, separators=(',', ':'))}\n")
        self.assertNotEqual(self.lane("plan-round", "other", str(self.dir / "round.json")).returncode, 0)

    def test_req_agent_014_ac3_the_weekly_run_gates_every_step_on_its_configured_model(self) -> None:
        workflow = yaml.safe_load(
            (REPO / ".github/workflows/benchmark.yml").read_text(encoding="utf-8")
        )
        cron = workflow[True]["schedule"][0]["cron"].split()
        # Once a week: a fixed minute, hour, and weekday.
        self.assertEqual(cron[2:4], ["*", "*"])
        self.assertTrue(all(field.isdigit() for field in (cron[0], cron[1], cron[4])), cron)
        steps = workflow["jobs"]["round"]["steps"]
        env = {name: value for step in steps for name, value in (step.get("env") or {}).items()}
        plan = workflow["jobs"]["plan"]["steps"][-1]["env"]["ROUND_STEP"]
        # A scheduled run has no inputs, so each falls back to its default.
        self.assertEqual(plan, "${{ inputs.step || 'every' }}")
        self.assertEqual(env["EVAL_MODELS"], "${{ inputs.models || 'configured' }}")
        self.assertEqual(env["EVAL_INJECTION"], "${{ inputs.injection || 'false' }}")
        runs = [step.get("run", "") for step in workflow["jobs"]["models"]["steps"]]
        self.assertIn("bash ops/ci/evals.sh models", runs)

    def test_req_agent_014_ac3_the_weekly_run_waits_for_nobody_and_reports_a_failure(self) -> None:
        workflow = yaml.safe_load(
            (REPO / ".github/workflows/benchmark.yml").read_text(encoding="utf-8")
        )
        jobs = workflow["jobs"]
        for name in ("models", "round"):
            # A round by hand keeps the environment with the required reviewer (ADR 0207).
            self.assertEqual(
                jobs[name]["environment"],
                "${{ github.event_name == 'schedule' && 'evals-weekly' || 'evals' }}",
            )
        # A round that waits for its approval must not hold back the weekly run.
        self.assertIn("github.event_name", workflow["concurrency"]["group"])
        alert = jobs["alert"]
        self.assertEqual(alert["needs"], ["plan", "models", "round"])
        self.assertIn("github.event_name == 'schedule'", alert["if"])
        self.assertNotIn("environment", alert)

    def test_req_agent_014_ac4_the_model_report_reaches_the_summary_and_fails_on_a_date(self) -> None:
        summary = self.dir / "summary"
        for exit_code in (0, 1):
            summary.write_text("", encoding="utf-8")
            self.stub(
                self.dir / "bin" / "pnpm",
                f'case "$*" in *model-retirement*) echo "PINNED MODELS"; exit {exit_code} ;; esac\n',
            )
            result = self.lane("models", GITHUB_STEP_SUMMARY=str(summary))
            self.assertEqual(result.returncode, exit_code, result.stderr)
            self.assertIn("PINNED MODELS", summary.read_text(encoding="utf-8"))

    def test_req_test_004_the_workflow_offers_every_eval_step(self) -> None:
        workflow = yaml.safe_load(
            (REPO / ".github/workflows/benchmark.yml").read_text(encoding="utf-8")
        )
        # PyYAML reads the key `on` as true.
        options = workflow[True]["workflow_dispatch"]["inputs"]["step"]["options"]
        source = (REPO / "apps/pipeline/src/evals/eval-plan.ts").read_text(encoding="utf-8")
        block = source.split("export const EVAL_STEPS = [", 1)[1].split("]", 1)[0]
        steps = [line.strip(' ",') for line in block.splitlines() if line.strip()]
        self.assertEqual(sorted(options), sorted([*steps, "every"]))


if __name__ == "__main__":
    unittest.main()
