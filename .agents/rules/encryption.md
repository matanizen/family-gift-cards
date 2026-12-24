---
trigger: model_decision
description: "Read before any work involving encryption, E2EE / zero-knowledge mode, household keys (HVK/DEK), envelope crypto, key wrapping/rotation, sealed boxes, or redaction of card codes and PINs — including src/lib/crypto/ and any API/MCP bridge that returns vault data."
---

# Encryption & secret handling

Crypto code lives in `src/lib/crypto/` (`envelope.ts`, `household-dek.ts`,
`e2ee-client.ts`, `e2ee-keystore.ts`, `sealed-box-server.ts`). This is the
highest-risk area in the repo: a silent regression here leaks families'
card codes. Slow down; prefer the smallest change that works.

- **Fail closed, always.** Missing/malformed key, failed unwrap, failed
  decrypt, unknown envelope version → throw/surface an error and stop.
  Never fall back to plaintext storage or display, never "best effort"
  decrypt, never treat ciphertext as if it were the secret.
- **Keys never travel in links or logs.** No key material (or anything
  derived that can decrypt) in URLs, query strings, invite links beyond
  the designed flow, logs, error messages, analytics, or PR/test text.
  Check error paths too — exceptions love to include their inputs.
- **Envelope discipline.** Data is encrypted under a household data key;
  the data key is wrapped per member. Don't invent new key hierarchies or
  reuse a key across households/purposes. New encrypted fields go through
  the existing envelope helpers, with version markers so old ciphertext
  stays readable.
- **Member removal = key rotation.** Removing a household member (or
  downgrading E2EE) must rotate/re-wrap so the removed member's copy of
  the key can't decrypt new data. If your change touches membership,
  invites, or account deletion, explicitly verify the rotation path still
  runs — and say so in the PR.
- **Redaction is allowlist-only.** Any response leaving the vault (API
  routes, MCP bridge, exports, AI scan results) includes fields by
  explicit allowlist. Never spread a decrypted row and delete sensitive
  fields — a new column would leak by default. Card codes, PINs, redeem
  URLs, notes, and E2EE metadata stay out unless the feature's whole point
  is showing them to the authenticated owner in the UI.
- **Server never sees E2EE plaintext.** In zero-knowledge mode the server
  stores and returns ciphertext only; don't add server-side decryption,
  search, or "helpful" plaintext caching for E2EE households. Features
  that need plaintext must degrade explicitly for E2EE, not bypass it.
- **No hand-rolled crypto.** Use the existing primitives/helpers and
  platform WebCrypto. No custom ciphers, no `Math.random` for anything
  security-relevant, no home-made KDFs or comparison of secrets with `==`
  where timing matters.
- **Tests are mandatory.** Changes here ship with behavioral tests in
  `src/lib/__tests__/` covering: round-trip, wrong-key/tampered-ciphertext
  failure (fails closed), and redaction of the fields above. A crypto
  change without a failing-without-the-fix test doesn't merge.
- **Migration interplay.** Schema changes for crypto metadata follow
  `.agents/rules/migrations.md` as well — read it too.
