# P1.5 statement extraction

## Decision

Use Node for the API, CSV parsing and financial denomination rules. Give selectable-text PDF parsing to a short-lived Python subprocess with pypdf 7.4.2. The Python worker emits only page-local text coordinates and bounded execution metadata. Node recognizes the table, proposes financial values, calculates statement evidence and hands a checked JSON envelope to P1.4. Python has no account, session, bank, Prisma or financial posting capability.

pypdf is a pure Python dependency distributed under BSD-3-Clause. Its supported visitor and parsing-limit APIs fit this limited layout contract. The runtime lock pins the wheel hash and installs no OCR, crypto, image, or optional decompression packages. PDF.js could keep one runtime but would still need an isolated process and a positional table contract. PyMuPDF offers native performance and is available under AGPL or a commercial license. pdfplumber adds a broader table and character-layout stack. The measured synthetic workload did not require that complexity. An internal network service would add authorization and operational costs without improving this synchronous boundary. OCR, arbitrary layouts and a durable worker are deferred. [pypdf release](https://pypi.org/project/pypdf/7.4.2/), [text extraction and visitor limits](https://github.com/py-pdf/pypdf/blob/main/docs/user/extract-text.md), [pypdf license](https://github.com/py-pdf/pypdf/blob/main/LICENSE), [PyMuPDF licensing](https://pymupdf.io/licensing), [pdfplumber](https://pypi.org/project/pdfplumber/).

## API and lifecycle

Both existing prefixes expose `GET /transactions/import/formats` and `POST /transactions/import/extract`. GET reports adapter revisions, file bounds and whether an extractor is configured. POST accepts format, MIME, optional extension, base64 bytes, optional adapter and grouping convention, and existing account and statement mapping configuration. The accepted browser security and import router wrap both routes. The dedicated upload budget is six per minute per IP, applied before request body parsing. The existing 90-request import router and P1.4 upload and confirmation limits remain in force. Compressed HTTP bodies are rejected.

The endpoint synchronously validates, extracts, and stages an owner-scoped batch. It returns the batch ID and latest revision with statement-level extraction metadata. Evidence is paginated on the existing batch rows route. Unsupported, failed, timed out and busy results have distinct error codes and create no successful extraction record. Disconnecting cancels running PDF work, and cancels the handoff if staging has not started. A staged batch created before a lost response remains visible in the owner's history. Retrying a lost upload may create another staging batch, with the original file digest available as a duplicate hint. Confirmation is separately owner-approved and uses the unchanged P1.4 idempotency key and ledger transaction.

## Resource envelope

| Boundary | Limit |
| --- | --- |
| HTTP extraction envelope | 1,064,960 bytes, canonical base64 contents and no compressed request body |
| PDF file | 768 KiB, strict PDF signature and end marker, at most 12 pages |
| PDF layout | Upright pages and repeated, nonoverlapping headers on each supported table page |
| PDF parser | Bounded stream, object, page-tree and operation budgets; at most 1 MiB of decoded page content, 192 KiB of extracted text and 3,500 positions |
| PDF subprocess | Two concurrent workers per API process, 4.5 seconds wall time, three CPU seconds, 512 KiB subprocess output |
| Memory | A 224 MiB address-space cap on Linux. On macOS a 192 MiB peak RSS watchdog, pypdf operation and decoded-byte bounds, and the parent deadline apply because macOS rejected setting the address-space cap. The watchdog is sampled, so it is not an OS memory sandbox. |
| CSV file | 48 KiB UTF-8, at most 140 physical table or metadata records and 12 cells per record, strict quoting, and no extra cells in transaction data |
| Financial handoff | At most 100 rows and 48 KiB of canonical JSON bytes, at most 1,000 code units per text evidence field and 160 per reference |

The process is started without a shell using a configured absolute executable and fixed worker script. It inherits no environment variables or database credentials. Its audit hook denies socket and process launch operations. PDF JavaScript, actions, attachments and forms in recognized active-content locations are rejected, and the parser never executes document content. It has no rendering, document-opening or network URL path. PDFs flow through pipes, with no temporary statement files. Image-only files and encrypted PDFs are explicitly unsupported. Process errors and raw parser diagnostics are discarded. The Python audit hook is an application guard. An isolated low-privilege runtime with network denial at the OS or container boundary is still required before release.

## Evidence and retention

The version-one contract includes an extraction ID, source digest, true source format, adapter and engine versions, masked account suffix, known period, declared currency, opening and closing evidence, source reconciliation and execution measurements. Each candidate has a stable source location and row key, allowlisted original fields, exact candidate date and amount, direction evidence, optional value date, reference, running balance, merchant, category reason and unresolved fields. The staging envelope follows the existing JSON batch format in PostgreSQL. Extraction metadata in the immutable revision preserves the original PDF or CSV format. No Prisma migration was required.

The extractor masks occurrences of the declared complete account number in retained narration, categories and references, including common spacing and hyphenation. Numeric transaction fields keep their independent financial interpretation. The only statement-level account identifier persisted is the last four digits. If a reference contains the masked account identifier, it is omitted from reliable reference identity. Real bank references and narrations remain sensitive evidence and are available only in the owner's batch. Raw uploaded files, filenames, addresses from metadata, concatenated document text and file paths are not retained. Source evidence follows the existing seven-day staging and confirmed-record retention policy. Confirmed provenance and receipt history stay linked to the ledger.

## P2 handoff

The bounded extractor accepts bytes and mapping, supports cancellation and returns a versioned source result before it reaches staging. A future worker can run that contract using a job-owned payload, the same resource limits and explicit tenant revalidation. Durable job publication, process supervision, rate limiting across replicas and retention enforcement for queued payloads remain separate P2 decisions. This phase starts no background job and has no external financial or AI provider.
