# Protocol

Status: planned; no wire contract is implemented.

Shared schemas and contracts belong in `packages/shared`. Define the event envelope, authorization boundaries, validation, versioning, lifecycle, cancellation, backpressure and reconnect semantics before feature integration.

Do not send captured media without explicit authorization. Never expose provider credentials to clients.
