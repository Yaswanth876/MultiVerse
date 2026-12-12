---
name: database-change-review
description: Plan or review persistence, schema, index and migration changes in MongoDB and Mongoose or task-authorized PostgreSQL and Prisma projects. Use when changing models, constraints, queries, or rollout steps.
---

# Database change review

- Determine the actual datastore, driver or ORM version, query shapes and deployment strategy before choosing a schema or migration. Keep MultiVerse on MongoDB and Mongoose unless the task explicitly changes the stack.
- For Watch Party, inspect the Room model and phase criteria. Review index support for room lookup and expiry, account for existing documents and concurrent updates, and preserve server-owned playback invariants. Treat TTL cleanup as eventual and keep associated video file cleanup explicit where applicable.
- For PostgreSQL tasks, pair this workflow with the installed Postgres skill. Justify indexes against observed filters and sort order, inspect plans using safe representative data, and review constraints, privileges, connection limits and tenant isolation where relevant.
- For Prisma tasks, use the installed major version and provider documentation. Review generated SQL before release when the chosen Prisma migration workflow generates SQL. Check locks, compatibility across running versions, backfills, and rollback or forward recovery. Rehearse against isolated data before touching a shared environment.
- Report the data affected, verification queries, and rollout dependencies. Redact connection strings and use representative test data.

See the [MongoDB TTL index documentation](https://www.mongodb.com/docs/manual/core/index-ttl/) and [Prisma migration documentation](https://www.prisma.io/docs/orm/prisma-migrate).
