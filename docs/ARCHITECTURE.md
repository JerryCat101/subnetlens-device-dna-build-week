# Architecture

Device DNA is a local control plane around online model reasoning. The design
keeps device selection, network authority, raw identity, approvals, and final
report validation inside Subnetlens while letting GPT-5.6 compare minimized
evidence and explain uncertainty.

## Components

| Component | Responsibility |
|---|---|
| Renderer | Provider setup, device selection, chat, progress, permission cards, result, evidence receipt, and diagnostics. |
| Provider manager | Explicit connection lifecycle, provider switching, cancellation, and status. |
| Local Codex bridge | Starts a bounded one-shot Codex process pinned to `gpt-5.6-terra`. |
| Direct OpenAI bridge | Optional user-owned API-key route using the same local tool contract. |
| MCP server | Loopback-only, bearer-authenticated access to exactly eight typed Device DNA operations. |
| Device DNA service | Cases, opaque aliases, minimization, evidence, hypotheses, permissions, probes, provisional rules, and final report validation. |
| Subnetlens foundation adapters | Existing scanner, history, passive discovery, and device-pattern services; intentionally omitted from this public snapshot. |

## Data flow

1. The user selects a local device or the synthetic fixture.
2. Device DNA creates a case and assigns an opaque alias.
3. The local service converts existing observations into typed minimized evidence.
4. After the user explicitly connects, the selected bridge starts an online
   GPT-5.6 investigation.
5. The model works only through the authenticated local Device DNA tool contract.
6. The model publishes ranked hypotheses with evidence IDs.
7. If more evidence is useful, the app opens a visible permission request.
8. Only an approved local operation runs; its sanitized result becomes new
   evidence.
9. The model submits a structured report.
10. The local service validates the report's schema, evidence references,
    freshness, uncertainty, and policy before the UI marks it complete.

## Eight typed operations

The exact operation names are visible in the MCP service implementation:

1. get service status;
2. get the active case;
3. inspect minimized evidence;
4. publish ranked hypotheses;
5. request an allowlisted probe;
6. test a provisional fingerprint rule;
7. request installation of an eligible provisional rule; and
8. complete the investigation with a validated report.

There is no generic shell, arbitrary URL fetcher, raw packet interface, credential
tool, or free-form target parameter.

## Identity and evidence minimization

The model-facing case uses an alias such as `device-07`. Raw addresses and names
remain in the local application state. Evidence is converted to bounded fields,
including numeric ports, normalized service families, coarse vendor/platform
signals, timing buckets, and sanitized results from approved checks.

The service rejects or drops raw identifiers, credentials, credential hashes,
vault values, URLs, raw banners, payloads, cookies, and certificate identity
fields from model-facing responses.

The user question and up to six recent messages are sent for conversation
continuity. Common address, URL, email, private-key, assignment, bearer, JWT, and
provider-token patterns are rejected before a provider starts. This reduces
accidental disclosure but is not represented as complete DLP.

## Provider routes

### Local Codex

- Uses the signed desktop-managed Codex executable for the current Windows user.
- Requires an existing ChatGPT/OpenAI sign-in and internet access.
- Starts one ephemeral run rather than a persistent task.
- Pins `gpt-5.6-terra`.
- Uses a read-only execution sandbox.
- Passes the question through standard input as marked untrusted data.
- Uses a fresh per-launch MCP bearer token through a constrained environment.

### User-owned OpenAI API key

- The user explicitly selects the route and supplies their own key.
- The key is encrypted locally through Electron/Windows secure storage.
- The key is never sent to Subnetlens servers.
- The bridge uses the Responses API and the same authenticated MCP tool contract.
- Requests include a persistent random installation UUID as OpenAI's
  `safety_identifier`. It contains no device, customer, account, or machine
  identity and is not sent to Subnetlens servers.
- This route is implemented but was not live-validated in the submitted release
  candidate.

Both routes contact OpenAI. “Local Codex” describes the local client and control
boundary, not offline model processing.

## Permission model

An AI request cannot approve itself. The local service creates a bounded request
that names the operation, impact, expected traffic, timeout, and reason. The app
shows that request to the user. Approval is one-time and expires; denial, timeout,
or cancellation performs no check.

The synthetic judge fixture uses a deterministic simulated check and sends no
traffic. Live devices can use only allowlisted low-impact operations with local
budgets and timeouts.

## Report validation

A completed report must contain:

- an identified or unresolved outcome;
- a whole-number confidence percentage;
- two or three ranked hypotheses;
- evidence IDs that exist in the active case;
- an explanation of support and contradiction;
- probe and rule state that matches the local ledger; and
- up to three concrete observations that would change the conclusion.

The local service rejects stale, malformed, uncited, unsupported, or policy-
inconsistent completion attempts. The interface renders from the saved report,
not from arbitrary assistant prose.

## UI state and motion

The investigation animation is derived from provider lifecycle and named tool
events. It communicates what the product is doing without showing or claiming to
show private model reasoning. User messages, investigation stages, permission
cards, reports, disclosures, provider setup, and device changes transition as
stateful UI elements rather than appearing as unrelated alerts.

Reduced-motion preferences are respected.

## Source map

- `src/main/services/deviceDnaService.js` - local policy and evidence authority.
- `src/main/services/deviceDnaMcpServer.js` - typed loopback MCP boundary.
- `src/main/services/deviceDnaCodexBridge.js` - Local Codex process boundary.
- `src/main/services/deviceDnaOpenAiBridge.js` - optional direct provider.
- `src/main/services/deviceDnaProviderManager.js` - lifecycle and switching.
- `src/main/services/deviceDnaProviderSettings.js` - encrypted local key storage.
- `src/main/ipc/deviceDna.ipc.js` - trusted renderer/main IPC boundary.
- `src/renderer/components/device-dna/` - judge experience and visual system.

The complete commercial application cannot be rebuilt from this curated snapshot;
see [Source snapshot boundary](SOURCE_SNAPSHOT_BOUNDARY.md).
