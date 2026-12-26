export const skillUri = 'tenonbox://guides/agent'
export const skill = `---
name: tenonbox-agent
description: Read a TenonBox site or request a scoped business operation through its MCP server.
---

# Connect

Use the site operator's exact HTTPS origin. The HTTP endpoint is **POST /api/mcp**.
For local stdio run **node cli/mcp-stdio.mjs**, setting TENONBOX_SITE and TENONBOX_TOKEN in the process environment.
Never paste the token into prompts, a URL, command arguments or tool inputs. Connect to one site per process.

# Operate

1. List tools on this connection. Its bearer credential has an explicit scope and can expire, rotate or be revoked.
2. For any write tool, include idempotencyKey and set preview: true in its arguments for a dry run. X-Preview: true (HTTP) and params._meta.preview are also accepted. A preview does not create an approval, a receipt, or a business change. Authentication may still refresh the credential’s last-used time.
3. If the operator authorizes the actual request, send idempotencyKey in the tool arguments. HTTP Idempotency-Key or params._meta.idempotencyKey also work; never mix conflicting keys. Reuse the same key only for retrying the same arguments.
4. A pending approvalId is a request, not a completed business action. The human must review in the site. This server cannot approve its own request. Do not retry it as a new action.
5. Report only what the server returned. On scope loss or unknown completion, stop and verify instead of guessing.

# Multi-site operations

Use the operator's named profile, verify its origin, list current scopes, then preview a write. The site-ops CLI takes a local JSON map (for example {"staging":{"origin":"https://staging.example","tokenEnv":"TENONBOX_TOKEN_STAGING"}}); point each alias at its own environment credential. Run node cli/site-ops.mjs profiles.json staging list, or pipe JSON into call OPERATION. Reads run immediately, writes default to preview. Only an authorized real request adds --commit KEY. Never retry an unknown result with a new key. Inspect the same approval ID and have a human decide in the site. Never ask the user to paste secrets.

Service principals have an independent ID and credential prefix, no password, and no browser session. The site's verified administrator sponsors access; disabling that account or revoking the credential ends access. Rotation changes the prefix and invalidates the previous key and pending work. Check recent-use timestamps and the audit history before revocation.

Public instructions contain no site secrets. Discovery and execution are separate permission checks.
`
