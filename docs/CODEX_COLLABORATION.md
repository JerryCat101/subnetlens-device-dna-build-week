# How Codex contributed

Codex was an engineering collaborator, not an automatic project generator and
not the product's final decision-maker.

## Research and architecture

Codex helped inspect the existing application, compare candidate integration
patterns, study the Build Week rules, and pressure-test the privacy and authority
boundary. The selected design keeps raw identity, target selection, permissions,
and report validation in Subnetlens while using GPT-5.6 for bounded comparison
and explanation.

## Implementation

Codex helped implement and review:

- the Local Codex and direct OpenAI provider bridges;
- the authenticated MCP service and tool schemas;
- minimization, input filtering, evidence ledgers, permissions, hypotheses,
  provisional rules, and report validation;
- provider setup and switching;
- the chat-first Device DNA experience, evidence fingerprint, privacy receipt,
  technical details, responsive layout, and motion system; and
- the isolated Windows Build Week package.

## Iteration with human feedback

The owner repeatedly tested the app and rejected designs that felt complicated,
small, abrupt, or unclear. Codex then used screenshots and observed behavior to
refine typography, width, small-screen layout, device selection, provider setup,
chat chronology, permission transitions, hover/click states, disclosures, and
the Live toggle.

This feedback loop materially changed the result. The old copy-prompt handoff was
removed from the main experience in favor of an explicit in-app connection and
normal conversation. The owner also required accurate wording that Local Codex
still uses OpenAI online.

## Verification and delivery

Codex helped create focused regression tests, visual captures, packaged-app
checks, a model comparison, signed-artifact verification, real-footage video
editing and narration, and this privacy-reviewed public snapshot.

The owner performed final UI review, approved signing, installed the exact build
on a separate Windows PC, approved the final video, and controls the Devpost and
YouTube submission.

## What GPT-5.6 contributes at runtime

At runtime, `gpt-5.6-terra` compares minimized evidence, publishes ranked
hypotheses, and produces a structured, cited explanation. Subnetlens independently
controls the local target and actions and validates the final report. This split
is the central product idea: model reasoning is useful, but authority and evidence
remain visible and locally enforced.
