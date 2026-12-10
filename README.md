# ISP-AHMD-UNI-PARAM

**LedgerLens: an agentic AI assistant for GST input tax credit (ITC) reconciliation in Indian MSMEs**

ISP 2026 group project, Ahmedabad University.

## The problem

Every month, small and mid-sized businesses in India have to match their purchase records against GSTR-2B (the auto-drafted ITC statement on the GST portal). Mismatches are common: a supplier files late, enters the wrong GSTIN, or reports a different invoice amount. Most MSMEs do this matching by hand in Excel, so they either lose input tax credit they were owed or claim credit they will later have to reverse with interest.

## What LedgerLens does

LedgerLens is an AI agent that runs the monthly reconciliation end to end, with a human approving anything that leaves the system.

1. **Ingest:** reads the company's purchase register (Excel/CSV or Tally export) and the GSTR-2B JSON downloaded from the GST portal.
2. **Match:** pairs invoices across the two sources using GSTIN, invoice number, date and amount, with fuzzy matching for typos and formatting differences.
3. **Classify:** sorts every invoice into *matched*, *amount mismatch*, *missing in 2B*, *missing in books*, or *wrong GSTIN*, and estimates the ITC at risk for each.
4. **Act:** drafts follow-up emails to the suppliers behind each mismatch and decides which credit can safely be claimed this month and which should be deferred.
5. **Report:** produces a one-page ITC summary for the accountant or owner to review and approve.

## Why agentic

A fixed script can match rows. The agent adds the judgment around it: choosing which matching rule to try when the obvious one fails, explaining why it flagged an invoice, deciding who to chase and in what tone, and remembering which suppliers are repeat offenders from month to month.

## Planned architecture

```
Purchase register ─┐
                   ├─► Parser ─► Matching engine ─► LLM agent ─► Supplier emails (drafts)
GSTR-2B JSON ──────┘                 │                  │
                                     └──► Rules & tools ┴─► ITC summary report
                                                              │
                                                     Human approval
```

- **Language:** Python
- **Agent framework:** LangChain / LangGraph (tool-calling agent)
- **Data handling:** pandas, rapidfuzz for fuzzy matching
- **Interface:** Streamlit dashboard
- **Data:** synthetic sample data only, no real taxpayer information

## Repository structure

```
ISP-AHMD-UNI-PARAM/
├── data/sample/     # Synthetic purchase registers and GSTR-2B files
├── src/
│   ├── parsers/     # Readers for Excel, Tally exports and 2B JSON
│   ├── matching/    # Invoice matching and classification
│   ├── agent/       # Agent prompts, tools and workflow
│   └── app.py       # Streamlit front end
├── docs/            # Proposal, reports and presentation
└── README.md
```

Folders are added as the project progresses.

## Getting started

```bash
git clone https://github.com/paramp1-afk/ISP-AHMD-UNI-PARAM.git
cd ISP-AHMD-UNI-PARAM
```

Install steps will be added once the first working version is pushed.

## Roadmap

- [ ] Finalise scope and sample data format
- [ ] Build parsers for purchase register and GSTR-2B
- [ ] Rule-based matching engine
- [ ] Agent layer for classification, explanations and supplier emails
- [ ] Streamlit dashboard and ITC summary report
- [ ] Testing on synthetic data, final report and demo

## Team

| # | Name | Enrollment No. |
|---|------|----------------|
| 1 | Devanshu Dadia | AU2310309 |
| 2 | Raghav Agarwal | AU2310089 |
| 3 | Param Patel (repository owner) | AU2310303 |
| 4 | Dhwanan Rathod | AU2310041 |

## Disclaimer

LedgerLens is an academic prototype. It is not tax advice and should not be used to file real GST returns.
