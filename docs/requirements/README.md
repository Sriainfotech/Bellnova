# Requirements

## Source documents (client)

| Document | Version | Received | Local file (git-ignored) |
|---|---|---|---|
| FTS: *Bellnova 24x7 Digital Platform – Functional & Technical Specification* | Unversioned, undated ("Primary Execution Document") | 2026-11-27 (PDF) | `docs/requirements/*.pdf` |
| DRD: *Mobile App & Web Platform – Developer Requirements Document* | v1.0, 14 Nov 2026 (confidential working draft) | 2026-11-27 (PDF) | `docs/requirements/*.pdf` |

The client documents are the primary source of truth. They are confidential, so `*.pdf` and
`*.docx` files in this folder are git-ignored (see OQ-008). Get copies from the project lead.

## Derived documents

| Document | Purpose |
|---|---|
| [REQUIREMENTS_ANALYSIS.md](REQUIREMENTS_ANALYSIS.md) | Roles, surfaces, functional and non-functional requirements, lifecycle comparison, phasing |
| [REQUIREMENTS_TRACEABILITY.md](REQUIREMENTS_TRACEABILITY.md) | Requirement → module → surface → phase → status |
| [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md) | Conflicts and decisions needed from the client |

No client business rule may be implemented until it traces to the FTS/DRD **and** any related
open question is closed.
