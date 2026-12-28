# Webhook integration

Subscribe to supported events using the authenticated webhook API. Only public HTTPS DNS destinations on port 443 are supported. Creation and POST /webhooks/:id/rotate reveal the new signing secret once. List and update responses omit it. Legacy subscriptions are quarantined until owner rotation.

See [Webhook security and signature v2](engineering/WEBHOOK_SECURITY.md) for event schemas, exact-byte verification, replay handling, destination limits and cutover. Delivery is best effort. The transactional outbox and durable retry planning remain P2 work.
