# ADR 0109: Local catalogue candidate preparation

## Status

Accepted; decided by the planning session under the owner's delegation.

## Decision

Add an explicitly invoked, local-only shell conductor taking a listings file, selected assets root,
closed shop presentation spec and separate output root. It calls the shipped marketplace, graphics
prepare/pack and studio mark implementations. The output is staged candidates and listing/evidence
ledgers, not an editor mutation, Keep, shop publication or approval.

The command reads only explicitly selected local inputs, treats listing links as inert strings,
rejects assets escaping their root and keeps immutable per-image attempts. It writes only to its
selected output root, refuses unrelated output roots and never overwrites differing candidate bytes.
Resume is hash-bound and selective retries preserve prior evidence. Per-row failures continue with
an exception record; usage, environment and fatal filesystem failures stop with exit 2.

The presentation grammar selects white/centre policy, named sizes, PNG/JPEG encoding, a supplied
native mark, closed filename tokens, blocking marketplace QC rules and registered local stage names.
An installed repository adapter may extend the local tone or separation registry. The spec never
chooses executable code, a shell, arbitrary imports, network recipients or cost authority.

No provider route, credential handling, remote fetch, download or paid fallback is added. Existing
stage guards stay intact. Numerical QC never approves a candidate; semantic checks remain explicitly
unchecked. Every output has listing/source identity and retained stage evidence.

## Evidence

Focused catalogue schema, identity, storage and CLI process tests cover these boundaries. The manual
at [catalogue preparation](../manual/catalogue.md) states the failure and review conventions and
limits the synthetic fixture evidence to plumbing and reproducibility.
