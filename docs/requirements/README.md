# Requirements

## Source documents (client)

| Document | Expected location | Status |
|---|---|---|
| Functional & Technical Specification (FTS) | `docs/requirements/BELLNOVA_FTS.docx` | **NOT YET PROVIDED** |
| Developer Requirements Document (DRD) | `docs/requirements/BELLNOVA_DRD.docx` | **NOT YET PROVIDED** |

The client documents are the primary source of truth. They are confidential, so
`*.docx` and `*.pdf` files in this folder are git-ignored. Each developer keeps a local
copy, obtained through the project lead.

## Derived documents

| Document | Status |
|---|---|
| `REQUIREMENTS_ANALYSIS.md` | **BLOCKED**: written after both source documents have been read |
| `REQUIREMENTS_TRACEABILITY.md` | **BLOCKED**: requires the analysis |
| [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md) | Active |

These derived documents are intentionally not created with guessed content. No client
business rule may be implemented until it is traced to the FTS/DRD or approved in
[OPEN_QUESTIONS.md](OPEN_QUESTIONS.md).
