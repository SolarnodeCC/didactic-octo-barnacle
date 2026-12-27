import { z } from "zod";

/** The fields that the release plan reads from GitHub's REST answers (REQ-NFR-021 AC14). */

export const CheckRunsSchema = z.object({
  check_runs: z.array(
    z.object({ conclusion: z.string().nullable(), completed_at: z.string().nullable() }),
  ),
});

export const CommitPullsSchema = z.array(
  z.object({
    number: z.number().int(),
    title: z.string(),
    body: z.string().nullable(),
    merged_at: z.string().nullable(),
    labels: z.array(z.object({ name: z.string() })),
  }),
);

export const WorkflowRunsSchema = z.object({
  workflow_runs: z.array(z.object({ id: z.number().int(), head_sha: z.string() })),
});

export const JobsSchema = z.object({
  jobs: z.array(
    z.object({
      name: z.string(),
      conclusion: z.string().nullable(),
      completed_at: z.string().nullable(),
    }),
  ),
});

export const OpenPullsSchema = z.array(z.object({ number: z.number().int() }));

/** Issues with the label `alert`; GitHub lists pull requests as issues with `pull_request`. */
export const AlertsSchema = z.array(
  z.object({ number: z.number().int(), pull_request: z.unknown().optional() }),
);
