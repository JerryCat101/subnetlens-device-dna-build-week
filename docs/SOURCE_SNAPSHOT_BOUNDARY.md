# Source snapshot boundary

This repository intentionally publishes only the Build Week Device DNA extension
and focused review evidence.

## Included

- Device DNA main-process services and IPC boundary;
- Local Codex and user-owned API provider implementations;
- authenticated MCP service and local policy engine;
- Device DNA renderer components and visual styles;
- focused unit, component, and end-to-end tests;
- a reference Codex plugin describing the bounded tool workflow;
- safe synthetic gallery images;
- public architecture, scope, benchmark, QA, and judge documentation; and
- signed-release identity and a read-only verification script.

## Deliberately omitted

- private Git history and remotes;
- the commercial Subnetlens shell and most product pages;
- discovery, deep-scan, passive-discovery, history, and fingerprint database
  implementations;
- customer, licence, billing, website, updater, and deployment services;
- signing configuration and accounts;
- commercial planning, owner actions, internal agent logs, and session material;
- generated build directories, raw captures, and local machine paths; and
- any real network, customer, credential, or account data.

## Consequence

`deviceDnaService.js` references foundation adapters that are not present here,
renderer components rely on the commercial application shell, and the published
end-to-end specifications reference fixture helpers from that omitted shell. The
snapshot is therefore substantial reviewable source, but not a promise that the
complete commercial app can be reconstructed from this repository.

The signed GitHub Release installer is the supported no-rebuild judge path. It is
the same candidate whose filename, bytes, hash, publisher, QA, separate-PC test,
and video were reviewed for submission.

No fake production adapters have been added to make the snapshot appear more
complete than it is.
