---
name: webapp-quality
description: Plan and run unit, API integration, and Playwright end-to-end tests for TypeScript web apps. Use for regression coverage, debugging failures, acceptance checks, or reviewing the evidence behind a change.
---

# Web application quality

- Read the phase acceptance criteria and discover the configured package scripts, lockfile and existing test harness. Use the repository's tooling. If a scaffold has no runnable package, report the missing prerequisite and give the smallest manual check that remains meaningful.
- Put deterministic computations such as byte ranges and playback time in unit tests. Use integration tests for validation, status codes, uploads, storage and authorization across a real request boundary, with isolated database state. Use browser tests for interactions that depend on the DOM, media or multiple users.
- If Playwright is in scope, use independent browser contexts for host and guest. Exercise the specified room flow and observe user-visible state, including reconnects or late joins when relevant. Use role or label locators and retrying assertions. Wait for the app's observable state instead of relying on arbitrary sleeps.
- For responsive UI checks, use desktop and narrow viewports, keyboard-only navigation and reduced motion. Review focus, labels, overflow, and transitions across loading, empty and error states. Follow the existing Tailwind breakpoint and motion conventions.
- Reproduce a failure with the smallest meaningful case. Use traces, browser console output and redacted server logs to locate the failing boundary. Run targeted checks first, then applicable typecheck, lint, tests and build. Report the commands and their outcomes. In reviews, give the file, impact and proposed fix in priority order.

See [Playwright best practices](https://playwright.dev/docs/best-practices) and [API testing](https://playwright.dev/docs/api-testing).
