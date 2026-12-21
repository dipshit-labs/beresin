# 0003. Designer authority over Proposal terms

- Status: Accepted
- Date: 2026-12-22

## Context

A Brief can lack essential details. Requiring Designer approval for every Clarification would delay fact gathering. Letting the Commission Agent send terms would let it make an offer on the Designer's behalf.

## Decision

Allow the Commission Agent to request one round of Clarification only when the Brief lacks essential information. Require the Designer to authorize the exact terms of a Proposal Version before Go sends it.

## Consequences

Go validates and delivers the Clarification without Designer approval. If the reply leaves gaps, the Commission Agent notes them in its recommendation. The Commission Agent cannot negotiate, offer discounts, or promise prices or dates.

Go validates the recommendation and saves it as a private Draft, not an offer. Go checks the Designer's authority and sends only the authorized terms without resuming the model. A Client creates an Agreement only by accepting that exact Proposal Version while it is still valid. Go checks the Client's access and the version's validity at acceptance.
