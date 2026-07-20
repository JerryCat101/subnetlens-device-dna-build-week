# Judge guide

This guide covers the signed Windows x64 Build Week edition of Subnetlens Device
DNA. The fastest reproducible walkthrough uses a synthetic mystery device, one
visible permission decision, and a locally validated GPT-5.6 report.

## Before you begin

For a live run, install the current Codex desktop experience on the same Windows
account, sign in with ChatGPT/OpenAI, and have internet access and available Codex
usage. Local Codex does not require an API key, but it does contact OpenAI.

The alternative **My OpenAI API key** route is implemented for users who prefer
their own API account. It stores a supplied key only on that PC through Windows
secure storage. That route was not live-tested for this release candidate and is
not needed for judging.

If Codex is unavailable, the app includes a visibly labelled recorded synthetic
result. It is a fallback for exploring the interface, not a fake live run.

## Install and verify

1. Download the exact release linked from the repository README.
2. Confirm the file is named
   `Subnetlens-Device-DNA-Build-Week-1.0.0-beta.8.exe`.
3. Confirm its SHA-256 is
   `61F35288FE307B067082CE65AE3D59917375039A662E3B1D489AE7FD1036D08C`.
4. Confirm Windows reports Authenticode status **Valid** and publisher
   **HELIOSOFT LTD**.
5. Install and launch **Subnetlens Device DNA**.

The read-only PowerShell verifier in `scripts/verify-release.ps1` checks the
filename, byte count, SHA-256, signature, publisher, and timestamp.

## Three-minute walkthrough

1. Open **Device DNA**.
2. Under **Connect Device DNA to AI**, select **Codex on this PC** and choose
   **Connect with Codex**. Merely opening the page does not connect to AI.
3. Choose **Try the safe sample**. It selects a deterministic synthetic device,
   resets the sample, and asks the default identification question.
4. When **Allow one quick local check?** appears, expand
   **What exactly will happen?**. Choose **Allow once** or **Not now**. The
   synthetic check is deterministic and sends no network traffic.
5. Watch the product stages: connect, review evidence, compare, permission, and
   answer. These are lifecycle and tool events, not private chain-of-thought.
6. Inspect the result. A complete report contains a most-likely identity,
   calibrated confidence, cited evidence, alternatives or contradictions, and
   observations that would change the answer.
7. Open the privacy receipt and **Technical details** to inspect the opaque alias,
   shared fields, withheld fields, evidence ledger, and connection state.
8. Ask a follow-up question if desired.

If Local Codex cannot connect, return to setup and choose
**Explore a verified sample result**. The replay does not contact AI or the
network and remains visibly labelled.

## What to verify

### Explicit connection

- Device DNA does not connect merely because the page is opened.
- The user selects Local Codex or a user-owned API key and presses **Connect**.
- **Refresh** rechecks the chosen route; **Switch** returns to provider setup.

### Privacy boundary

- The local UI may show the real selected device.
- The model-facing tools use an opaque alias such as `device-07`.
- The question, bounded recent conversation, numeric ports, normalized service
  families, coarse platform/vendor families, and sanitized approved-check
  results may be sent to OpenAI.
- Raw IP/MAC addresses, hostnames, credentials, credential hashes, vault data,
  raw banners, URLs, payloads, and certificate identity fields are withheld.
- The material is pseudonymized and minimized, not anonymous.
- Only the direct API-key route adds a persistent random installation UUID as
  OpenAI's `safety_identifier`; it contains no device, customer, account, or
  machine identity.

### Permission and validation

- Chat text never approves a network action.
- Each live local check needs a fresh, visible, expiring approval.
- Subnetlens owns the selected target, allowlist, timeout, and probe budget.
- Raw AI prose is not promoted directly to a product conclusion.
- A complete result must pass the local schema, evidence-citation, and policy
  checks.

## Local Codex process controls

The primary route launches a one-shot Codex child pinned to `gpt-5.6-terra`.
It uses a read-only execution sandbox and the authenticated Device DNA loopback
service as its application tool boundary. A fresh random bearer token is created
for each app launch and is not placed in command-line arguments.

The user's question is sent through standard input as untrusted data. The child
does not inherit arbitrary shell, browser, web-search, or unrelated plugin access
from the product workflow.

## Troubleshooting

| Symptom | Action |
|---|---|
| Codex not found | Install or update Codex for this Windows account, then choose **Check again**. |
| Codex signed out | Choose **Open Codex**, sign in, return to Device DNA, and refresh. |
| Usage unavailable | Wait for usage to become available or use the recorded sample. |
| Approval disappeared | It expired. Restart the question and review the new request. |
| Investigation appears stuck | Respond to a visible approval, or cancel and retry. |
| No live devices | Use the safe sample, or switch to **My network**, choose a profile, and scan. |
| API key rejected | Re-enter the user's own valid key or switch to Local Codex. |

## Uninstall

Open Windows **Installed apps**, find **Subnetlens Device DNA**, and choose
**Uninstall**. The Build Week edition uses a separate application identity from
the standard Subnetlens installation.
