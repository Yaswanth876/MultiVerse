---
name: webapp-release
description: Plan and verify full-stack releases, GitHub Actions and Docker changes, environment configuration, Vercel frontend deployment, and backend production readiness. Use when changing CI, release settings, deployment targets, or operational checks.
---

# Web application release

- Inspect the Git state, manifests, lockfile, existing CI and hosting configuration. Derive the build, test and deployment commands from the workspace. Record the release commit or artifact and distinguish preview, staging and production targets.
- In GitHub Actions, use least-privilege token permissions, pin third-party actions to full commit SHAs and keep privileged jobs and environment secrets away from untrusted change execution. Run the repository's type, test and build checks before promoting artifacts.
- For Docker, keep the build context small, separate build dependencies from the runtime, and keep credentials out of the image and layers. Validate startup, readiness and graceful shutdown using the intended runtime configuration.
- For Watch Party, validate the frontend API and Socket.io endpoints, backend WebSocket support, allowed origins, video persistence and byte-range delivery. The current room design expects a single backend instance. Confirm these assumptions against the selected provider before changing infrastructure.
- Check credentials by name and scope without printing values. Verify a preview with health and smoke checks, and define the production signals to watch, such as HTTP error rates, socket disconnects and storage errors. Record the compatible rollback target or forward recovery for database changes. Confirm the intended target before publishing or mutating a live environment.

References by task

- [GitHub Actions secure use](https://docs.github.com/en/actions/reference/security/secure-use)
- [Docker build best practices](https://docs.docker.com/build/building/best-practices/)
- [Vercel production rollback](https://vercel.com/docs/deployments/rollback-production-deployment)
