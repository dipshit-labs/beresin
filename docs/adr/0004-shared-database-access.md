# Scoped PostgreSQL reads for the Commission Agent

Commission Agent tools read the business data needed for the current Commission directly from PostgreSQL through scoped, read-only access. The Commission Agent can write only its own workflow state. Go owns all business writes, including validating agent results and saving private Drafts.

We rejected routing each read through Go because it adds a service round trip and a direct dependency on the Go API. We rejected unrestricted database access because it would expose unrelated business data and allow the Commission Agent to bypass Go's validation on writes.
