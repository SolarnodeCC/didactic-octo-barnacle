---
title: Writing an ADR
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
---

# Writing an ADR

## When an ADR is needed

Write an ADR when a change:

- adds, replaces, or removes a technology, service, or external data source;
- changes how components talk to each other, where data is stored, or how it is identified;
- changes the scoring model, an eval threshold policy, or a CI gate;
- is hard to reverse, or the team discussed alternatives before choosing.

A choice in one package that is easy to change later needs no ADR.

## Lifecycle

1. **Proposed**: the ADR is merged with frontmatter `status: draft`. Documents may cite it only as a proposal.
2. **Accepted**: a code owner of `docs/kt` accepts it in a pull request that sets `Decision status: Accepted` and `status: approved` and updates the affected documents.
3. **Superseded**: a new ADR replaces it. The old ADR only gets the status `Superseded by NNNN`.

Accepted ADRs are exempt from the 90-day warning of `scripts/check-kt.py`.

## Template

Start from the [template](template.md).
