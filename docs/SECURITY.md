# Security Baseline

## MVP rules
- No exchange API keys or private credentials are required.
- Do not request or store exchange secrets in the frontend.
- Do not commit `.env` files, tokens, cookies, private keys, or personal data.
- Validate and bound all user-controlled API parameters.
- Apply request timeouts and safe error mapping to upstream calls.
- Do not expose stack traces, environment variables, or internal secrets in API responses.
- Avoid logging full upstream payloads if they may contain sensitive data.
- Keep dependencies minimal and review license/security advisories before adoption.

## Future authenticated integrations
Any future account connection requires a separate security design:
- Prefer read-only permissions first.
- Never request withdrawal permissions.
- Encrypt secrets at rest and restrict access.
- Keep secrets server-side, not in browser storage or client bundles.
- Provide revoke/disconnect functionality.
- Add audit logs and explicit user consent.
- Separate paper-trading and live-trading environments.
- Require risk limits, confirmation steps, and a kill switch before any live execution.

## Important limitation
A PWA cannot guarantee background execution after the browser is closed. Any future always-on automation must run in a separately designed, secured service or agent.
