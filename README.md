# Subnetlens Device DNA

**Ask what an unknown network device is, then inspect the evidence behind the answer.**

![Subnetlens Device DNA evidence-backed result](gallery/device-dna-02-recorded-result.png)

This repository is the public review snapshot and signed Windows judge build for
the Subnetlens Device DNA entry in OpenAI Build Week 2026. Device DNA turns a
device discovered by Subnetlens into a permission-gated GPT-5.6 investigation,
then validates the model's conclusion against local evidence before showing it.

This is a fresh, curated repository. It contains no private repository history,
customer data, credentials, licensing backend, commercial scanner database, or
signing configuration.

## Judge quick start

The supported judge path is the signed Windows x64 installer; rebuilding the
commercial application is not required.

1. Download
   [`Subnetlens-Device-DNA-Build-Week-1.0.0-beta.8.exe`](https://github.com/JerryCat101/subnetlens-device-dna-build-week/releases/download/v1.0.0-beta.8-build-week/Subnetlens-Device-DNA-Build-Week-1.0.0-beta.8.exe).
2. Confirm Windows shows **HELIOSOFT LTD** as the verified publisher.
3. Launch **Subnetlens Device DNA**.
4. Choose **Codex on this PC**, then **Connect with Codex**. This uses the
   existing Codex/ChatGPT sign-in on that Windows account and still contacts
   OpenAI for model processing.
5. Choose **Try the safe sample**. The fixture is synthetic and its sample check
   sends no network traffic.
6. Review the visible read-only permission and choose **Allow once** or
   **Not now**.
7. Inspect the conclusion, cited evidence, alternatives, uncertainty, privacy
   receipt, and technical details.

If Local Codex is unavailable, choose **Explore a verified sample result**. It
is clearly labelled as a recorded synthetic replay and does not pretend to be a
live model run.

Exact release identity:

| Field | Value |
|---|---|
| Version | `1.0.0-beta.8` |
| Size | `121,887,016` bytes |
| SHA-256 | `61F35288FE307B067082CE65AE3D59917375039A662E3B1D489AE7FD1036D08C` |
| Authenticode | Valid |
| Publisher | `HELIOSOFT LTD` |
| Platform | Windows x64 |

You can independently verify the download with
[`scripts/verify-release.ps1`](scripts/verify-release.ps1).

## What was built during Build Week

Subnetlens already existed as a Windows network discovery, inventory,
monitoring, and diagnostic application. The entry does not claim otherwise.

During the eligible beta.8-and-later period, the project completed a broad
reliability and readability pass and built the focused Device DNA edition:

- an explicit first-use choice between Local Codex and a user-owned OpenAI API
  key, with no automatic AI connection merely from opening the page;
- a loopback-only, bearer-authenticated MCP boundary with eight typed tools;
- opaque device aliases and minimized model-facing evidence;
- visible, expiring, one-time permission gates for read-only checks;
- ranked hypotheses, required evidence citations, contradiction handling, and a
  local schema/policy gate before any answer is treated as complete;
- a conversational interface with truthful lifecycle animation rather than
  hidden chain-of-thought;
- a deterministic safe sample and visibly labelled recorded fallback;
- responsive typography, layout, navigation, and motion improvements;
- Network Map rendering, packaged-app, logging, and recovery hardening; and
- focused automated, visual, packaged, signed-installer, and independent-PC QA.

See [Build Week scope](docs/BUILD_WEEK_SCOPE.md) for the exact boundary.

## How GPT-5.6 is used

The primary route launches a one-shot Local Codex investigation pinned to
`gpt-5.6-terra`. The optional direct route uses the user's own OpenAI API key and
the Responses API. Both routes use the same local Device DNA service and tool
contract.

The model can compare bounded evidence, publish two or three ranked hypotheses,
request an allowed local check, and submit a structured report. It cannot choose
an arbitrary network target, turn chat text into permission, receive vault
credentials, or promote unvalidated prose directly into the product result.

```mermaid
flowchart LR
    A["Selected local device"] --> B["Local minimization and opaque alias"]
    B --> C["Authenticated loopback MCP - 8 typed tools"]
    C --> D["GPT-5.6 through Local Codex or user API key"]
    D --> E["Ranked hypotheses and cited report"]
    E --> F["Local schema, evidence, and policy validation"]
    F --> G["Human-readable answer and privacy receipt"]
    C --> H["Visible permission request"]
    H --> I["Approved read-only local check"]
    I --> C
```

## Privacy and authority boundary

Device DNA is privacy-minimized, not anonymous and not offline AI.

The selected route sends the user's question, bounded recent conversation, and
minimized evidence to OpenAI. Model-facing evidence may include numeric ports,
normalized service families, coarse manufacturer or operating-system families,
and sanitized results of approved checks.

The optional direct API-key route also sends a persistent random installation
UUID in OpenAI's `safety_identifier` field for abuse monitoring. It is generated
locally and contains no device, customer, account, or machine identity. It is not
sent to Subnetlens servers. The Local Codex route does not use this field.

Raw IP addresses, MAC addresses, hostnames, credentials, credential hashes,
vault data, URLs, raw banners, payloads, and certificate identity fields are
withheld from Device DNA tool responses. The local UI can still show the real
selected device so the user knows what they are investigating. Input filtering
rejects common secret and identifier patterns, but it is a guardrail rather than
a complete data-loss-prevention system, so users should not type secrets.

No local check runs because the model asks for it in prose. Subnetlens owns the
target, policy, timeout, limits, and visible approval. A result is shown as
complete only after the local service validates its structure and evidence IDs.

See [Architecture](docs/ARCHITECTURE.md) and the
[Judge guide](docs/JUDGE_GUIDE.md) for details.

## Source snapshot boundary

The source in `src/`, the focused tests, and the reference plugin are genuine
Device DNA implementation material published for technical review. They are not
a standalone source distribution of the commercial Subnetlens application.
The proprietary scanner, inventory, application shell, pattern database,
licensing services, updater, and other product modules are deliberately omitted.

Some included services therefore reference private foundation adapters that are
not present here. The signed installer is the supported runnable judge path. See
[Source snapshot boundary](docs/SOURCE_SNAPSHOT_BOUNDARY.md).

## Verification evidence

- Integrated project suite: **35 files / 458 tests passed**.
- Typecheck and production renderer build passed.
- Device DNA Electron flow: **6/6 passed**.
- Packaged metadata/launch checks: **2/2 passed**.
- Signed packaged Local Codex safe-sample check: **passed**.
- Network Map leave/return rendering and logger `EPIPE` regressions: **passed**.
- 900x600, 1366x768, 1920x1080, and wide-screen visual checks: **passed**.
- Installer, installed application, and uninstaller: Authenticode **Valid**.
- The owner installed and tested the exact signed installer on a separate home
  Windows PC on 2026-07-20 and reported the flow working correctly.

The optional user-owned API-key route is implemented but was not live-validated
for this candidate because no API key was available. It is not required for the
judge walkthrough and is not represented here as tested.

See [QA summary](docs/QA_SUMMARY.md) and the controlled
[model benchmark](docs/BENCHMARK_2026-07-18.md).

## Gallery

| Connection setup | Validated result |
|---|---|
| ![Private connection setup](gallery/device-dna-01-private-setup.png) | ![Recorded validated result](gallery/device-dna-02-recorded-result.png) |
| Evidence receipt | Technical details |
| ![Evidence receipt](gallery/device-dna-03-evidence-receipt.png) | ![Technical details](gallery/device-dna-04-technical-details.png) |

## Codex collaboration

Codex was used as an engineering collaborator for repository research, threat
modelling, implementation, UI iteration, test design, bug hunts, packaged QA,
release verification, and the real-footage demo workflow. Product decisions and
release approval remained with the owner. See
[Codex collaboration](docs/CODEX_COLLABORATION.md).

## Limitations

- Windows x64 only.
- Live reasoning needs internet access and available Codex usage or the user's
  own funded API key.
- Device identity remains a probabilistic conclusion, not proof.
- The direct API-key route is implemented but not live-tested in this candidate.
- The public source snapshot cannot rebuild the full commercial application.

## Licence

The published source is source-available for review and hackathon evaluation;
it is not an open-source release. The signed executable remains governed by its
included EULA. Subnetlens names, marks, and visual identity are reserved.
See [LICENSE.md](LICENSE.md), [NOTICE.md](NOTICE.md), and
[TRADEMARKS.md](TRADEMARKS.md).
