# Device DNA model benchmark - 2026-07-18

Status: development measurement, not a latency or accuracy guarantee.

## Purpose

Choose the default model for the bounded Device DNA synthetic investigation.
Production model selection remains hard-coded; this comparison did not create a
user-selectable model setting.

## Controlled setup

- Same Windows machine and signed-in Codex desktop session.
- Same synthetic device fixture, minimized evidence, question, MCP tools, and
  single approval decision.
- Web search disabled.
- Each model used its Codex CLI-default reasoning effort; reasoning effort was
  not separately pinned.
- Models compared: `gpt-5.6-terra` and `gpt-5.6-sol`.
- No real network target was used.

## Observations

| Run | Model | Wall time | Result |
|---|---|---:|---|
| Paired comparison A | `gpt-5.6-terra` | 29.578 s | Completed the camera-like fixture with a structured conclusion. |
| Paired comparison B | `gpt-5.6-sol` | 41.072 s | Completed the same bounded workflow with a structured conclusion. |
| Final contract verification | `gpt-5.6-terra` | 24.860 s | Stored 88% confidence, cited four evidence IDs, included three change conditions, and used one approval. |

The first paired run exposed an ambiguous confidence field. The contract was
then changed to an integer `confidencePercent` from 0 to 100 for reports and
hypotheses, with evidence IDs required. The final Terra run verified that
corrected contract.

## Decision

Use `gpt-5.6-terra` in production. In this one controlled fixture it completed
the same bounded outcome materially faster than Sol. This is a product-specific
development choice, not a claim that Terra is always faster or better.
