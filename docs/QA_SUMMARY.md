# Release-candidate QA summary

**Recorded:** 2026-07-20, Europe/Athens

**Scope:** OpenAI Build Week custom edition

**Candidate:** `1.0.0-beta.8`

## Automated and visual checks

| Check | Result |
|---|---|
| Integrated unit suite | PASS - 35 files, 458 tests |
| Typecheck | PASS |
| Production renderer build | PASS |
| Device DNA Electron flow | PASS - 6/6 |
| Repeatable visual gallery capture | PASS - 1/1 |
| Packaged metadata, fuses, guide, and launch | PASS - 2/2 |
| Packaged Local Codex safe-sample investigation | PASS |
| Network Map after scan and leave/return | PASS in seeded regression |
| Logger `EPIPE` hardening | PASS in automated regression |
| 900x600 layout | PASS - no horizontal page overflow |
| 1366x768, 1920x1080, and wide-screen result review | PASS |
| Closed technical-details keyboard isolation | PASS |
| Hidden licence/settings dead ends in custom edition | PASS |

The live packaged check used the synthetic safe sample and a visible approval.
It required a locally validated most-likely result and evidence receipt. It did
not target a real network device.

## Signed artifact

| Field | Value |
|---|---|
| Filename | `Subnetlens-Device-DNA-Build-Week-1.0.0-beta.8.exe` |
| Bytes | `121887016` |
| SHA-256 | `61F35288FE307B067082CE65AE3D59917375039A662E3B1D489AE7FD1036D08C` |
| Product | Subnetlens Device DNA |
| Version | `1.0.0-beta.8` |
| Authenticode | Valid |
| Signer | `CN=HELIOSOFT LTD, O=HELIOSOFT LTD, L=London, C=GB` |
| Timestamp | Microsoft timestamp present |

The installer, installed application, and uninstaller were exercised locally and
reported valid signatures. The owner then installed and tested this exact signed
build on a separate home Windows PC on 2026-07-20 and reported that everything
worked correctly.

## Gallery safety

The four 1800x1200 gallery images use only the immutable synthetic replay. They
contain no real-network identifiers, account details, API keys, local filesystem
paths, or embedded PNG text metadata.

## Deliberate limitation

The optional user-owned API-key route is implemented but not live-validated in
this candidate because no API key was available. The primary Local Codex route
and recorded fallback do not depend on that test.
