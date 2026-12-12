---
name: node-api-engineering
description: Design or review TypeScript Node.js and Express APIs, Socket.io handlers, upload and streaming endpoints, middleware, and application security controls. Use when changing a request boundary, access check, or server-side error flow.
---

# Node API engineering

- Read the applicable phase and shared event schemas before changing Watch Party. Keep the server authoritative for playback. Validate REST inputs and socket payloads with the project's Zod schemas at ingress and put domain logic in services. Apply the existing host check before mutations and keep shared contract changes subject to the root instructions.
- Specify the method, response schema and status codes, including failure cases. Keep errors typed through the service layer and translate them at the HTTP or socket boundary. Use structured request logs with correlation IDs and redact credentials, session values and connection strings.
- Review authorization at the resource boundary on every mutation. For a task that explicitly adds authentication, use the selected session mechanism consistently, expire and rotate sessions as appropriate, and use Secure, HttpOnly and suitable SameSite settings for cookie sessions. Assess CSRF for cookie-authenticated state changes and use parameterized queries, context-aware output encoding and narrowly configured CORS. Keep existing MVP identity and auth scope unless the task changes it.
- Apply body and upload limits before heavy processing. Validate permitted content, generate server-side file names and confine writes to the configured storage area. Clean up partial files. Stream reads and preserve range semantics. Scope rate limits to expensive and sensitive actions and verify trusted proxy configuration before deriving client identity from forwarded addresses.
- Cover malformed inputs, forbidden actions, missing resources and expected error responses with local tests. For security reviews, tie findings to code, impact and a concrete remediation.

References by task

- [Express production security](https://expressjs.com/en/advanced/best-practice-security/)
- [OWASP ASVS](https://asvs.owasp.org/)
- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
