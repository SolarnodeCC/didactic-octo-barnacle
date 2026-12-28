# Research Opportunity Intelligence Platform

[![CI](https://github.com/SolarnodeCC/didactic-octo-barnacle/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/SolarnodeCC/didactic-octo-barnacle/actions/workflows/ci.yml)

Innovation teams, consultants and venture builders spend hundreds of hours manually reviewing research papers to identify commercially viable opportunities. Most promising discoveries never reach the market because there is no scalable process for translating scientific findings into validated software concepts. Goal is to transform scientific research into validated software opportunities, startup concepts, and enterprise innovation initiatives.

> This README is a summary. The knowledge transfer (KT) documents in [`docs/kt/`](docs/kt/README.md) are the source of truth for requirements, architecture, and the test strategy. Coding agents start at [`AGENTS.md`](AGENTS.md).

## Overview

The platform automatically analyzes scientific publications from OpenAlex, arXiv, and Semantic Scholar, and identifies opportunities for SaaS products, AI solutions, digital services, enterprise software, across eight target industries: automotive, aerospace and defense, consumer products and retail, energy and utilities, banking, insurance, the public sector, and life sciences.

```text
Scientific Research → Problem Discovery → Market Analysis → Competitive Analysis
→ Software Opportunity Discovery → Startup Generation → Business Case Creation
→ Opportunity Scoring
```

## Documentation

| Topic | KT document |
|---|---|
| Problem, vision, target industries | [Overview](docs/kt/overview.md) |
| Architecture, data model, orchestration, security | [Architecture](docs/kt/architecture/README.md) |
| Academic data sources | [Data sources](docs/kt/data-sources/README.md) |
| Multi-agent framework | [Agents](docs/kt/agents/README.md) |
| Opportunity scoring | [Scoring](docs/kt/scoring.md) |
| MVP roadmap | [Roadmap](docs/kt/roadmap.md) |
| Requirements | [Requirements](docs/kt/requirements/README.md) |
| Test strategy | [Test strategy](docs/kt/test/README.md) |
| Checks, CI, secrets | [Operations](docs/kt/operations.md) |
| Decisions | [ADRs](docs/kt/decisions/README.md) |
| Open questions | [Open questions](docs/kt/open-questions.md) |

## Technology stack

Cloudflare Workers, Workflows, Queues, D1, R2, Vectorize, and AI Gateway; Next.js on Workers (OpenNext) with Tailwind CSS; plain TypeScript agents on Workers AI models through AI Gateway, with Anthropic only as the eval judge (ADR 0049). Details are in the [technology stack](docs/kt/architecture/technology-stack.md).

## Quick start

Node 24 and pnpm via Corepack (ADR 0008), Python 3, and `make`:

```bash
make setup          # the install command from .cursor/environment.json
bash scripts/ci-doctor.sh
pnpm check          # the config, toolchain, and e2e lanes CI runs (ADR 0132)
pnpm check:fast     # the Python checks, lint, and format check
```

`scripts/ci-local.sh` runs one lane by name (`fast`, `config`, `toolchain`, or `e2e`). The lanes live in `ops/ci/`, and the workflows call the same scripts. To run the fast lane before every push, set `git config core.hooksPath ops/git-hooks`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Run `pnpm check` before you open a pull request; CI runs the same lanes.

---

## License

MIT License

---

## Contributors

Built with:

- Cursor
- Claude Code
- GitHub
- Cloudflare
- OpenAI
- Anthropic

Contributions are welcome.
