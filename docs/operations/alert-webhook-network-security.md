# Operational alert webhook network security

The HTTPS alert channel accepts only a deployment-owned endpoint on an exact allowlisted hostname. This is an application-level destination check, not a substitute for network egress controls.

Production deployments MUST enforce outbound network policy at the workload or platform boundary:
- permit TCP 443 only to the approved alert receiver or an approved egress proxy;
- deny loopback, private, link-local, multicast, carrier-grade NAT, metadata-service and other non-public destinations;
- prevent DNS rebinding from bypassing the policy by applying the policy to the resolved destination address at connection time;
- do not expose endpoint, hostname or signing secret to tenants or ordinary application users;
- use a dedicated receiver that validates timestamp and HMAC over the exact raw body and durably deduplicates the idempotency key before acknowledging;
- return a unique receipt and explicit idempotency-accepted header only after durable acceptance.

The application performs a DNS preflight and rejects hostnames with no answers or any non-public answer. DNS preflight alone cannot eliminate a rebinding race between lookup and connection. The production egress policy (or a trusted egress proxy that pins and validates the destination at connection time) is therefore a release requirement.

If the endpoint is not configured, alert events remain in the durable outbox. Do not configure a production webhook until the receiver contract, egress policy, secret rotation, receipt persistence and end-to-end failure/recovery tests have been verified.
