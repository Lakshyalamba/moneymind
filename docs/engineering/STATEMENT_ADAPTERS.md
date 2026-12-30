# Statement adapters and financial evidence

## Tested variants

| Identifier | Structural contract |
| --- | --- |
| `sbi` | Transaction Date, Value Date, Description, Ref No., Debit, Credit and Balance |
| `hdfc` | Date, Narration, Chq./Ref.No., Value Dt, Withdrawal Amt., Deposit Amt. and Closing Balance |
| `icici` | Transaction Date, Value Date, Transaction Remarks, Cheque Number, Withdrawal Amount, Deposit Amount and Balance, with optional ISO currency suffixes in headings |
| `axis` | Tran Date, Value Date, Particulars, Chq No, Amount, DR/CR and Balance |
| `generic` | A unique explicit date and description envelope with amount, debit or credit, and optional type, currency, category, reference, value date and balance columns |

These are synthetic, labelled layout contracts, not bank integrations. Recognition requires a structural match of the whole table heading with a distinction between transaction date and value date. Neither a bank logo nor a bank name is used as evidence. When a heading admits multiple matches, explicit adapter selection is required. Conflicting mappings, unknown columns, and unrecognized tables are rejected. Use the existing generic structured import when a statement is mapped outside the app. PDF reading uses text fragments ordered by page position and column anchors, with bounded wrapped narration below a recognized row. Each supported PDF page must have a repeated table heading and at least one admitted transaction row. Blank, footer-only and partially unsupported documents are rejected as a whole. Unsupported examples include encrypted, scanned, rotated, interleaved or non-tabular layouts and text requiring OCR. A multi-cell record before the first recognized heading causes rejection, even if its date is malformed. Single-cell introductory metadata can be ignored. CSV columns may be reordered when a valid table heading gives each one a unique role. CSV supports repeated headings, recognized metadata in their own records, CRLF/LF, quoting and UTF-8 BOMs.

## Exact financial rules

Currencies are INR, USD, EUR and whole-unit JPY. Explicit currency columns or a supported statement currency header supply evidence. The existing confirmed mapping is used only for missing currency. Supported numeric grammars use a decimal point, with plain, Indian or international grouping chosen by the adapter or explicitly overridden. Ambiguous decimal commas, malformed grouping, invalid signs, excess precision and conflicting debit/credit evidence remain unresolved. Currency symbols require compatible source evidence or mapping. A row with currency evidence conflicting with a declared statement or column denomination rejects the document. A mapped signed amount treats unsigned positive values as credits and checks any explicit direction against that convention. Parentheses indicate negative amounts only in the grouping adapter modes. Axis DR/CR labels and signed amounts are checked for agreement. Direction is stored separately from the positive magnitude. Explicit internal or own-account movements cannot enter routine cash flow through extraction.

ISO dates and explicitly declared or owner-mapped DD/MM/YYYY and MM/DD/YYYY dates become UTC calendar dates. A conflicting owner mapping and source declaration requires correction. Future or invalid calendar dates remain unresolved. Value dates are evidence only and cannot silently replace a missing transaction date. Posting uses the P1.4 exact parser, USD/EUR/INR decimal precision, JPY whole units, a valid open account, and the approved revision.

## Merchant and category evidence

Payment channel, merchant, financial direction and category are distinct fields. Bounded word and alias matches use the existing global merchant rules with deterministic recognition for UPI, NEFT, IMPS, RTGS, card and ATM labels. A matched channel provides no category. The category precedence is explicit source or owner review category, existing owner rule, a unique deterministic merchant match, a known narration pattern, then unresolved. Competing merchants are exposed as ambiguous. A suggestion has a source and reason, and is still subject to explicit row approval. Owner corrections do not generate rules. No external provider is called during extraction.

## Reconciliation

Statement reconciliation checks opening plus credits minus debits against the stated closing, using exact decimal arithmetic. Consecutive running balances require all row balances and explicit chronological order or unambiguous date ordering. An all-same-date set with no order declaration remains insufficient. Out-of-period dates, repeated reliable references, unresolved financial fields or missing balance evidence produce a warning or incomplete result. A mismatch shows the calculated balance and difference. A mathematically matching statement is evidence about those rows rather than proof every source value is accurate. Imported and selected totals, the source statement and the tracked MoneyMind account are separate. No balancing entries, FX, inferred opening positions or automated transfer pairing are added.
