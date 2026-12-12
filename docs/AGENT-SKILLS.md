# Agent skills

[AGENTS.md](../AGENTS.md) is the shared engineering standard. The Copilot instructions already point to it, and the phase workflow remains in place. Use the workspace root when opening the project. Each skill has one copy in `.agents/skills/<name>/SKILL.md`.

| Agent | Workspace support |
| --- | --- |
| Codex | Discovers the shared skills and reads the root `AGENTS.md`. [Skills documentation](https://learn.chatgpt.com/docs/build-skills) |
| GitHub Copilot | Discovers the shared skills on supported surfaces. Repository-wide instructions live in `.github/copilot-instructions.md`. GitHub-hosted discovery requires these files in the repository on GitHub. [Skills documentation](https://docs.github.com/en/copilot/concepts/customizations/agent-skills) |
| Google Antigravity | Discovers the shared skills and reads root `AGENTS.md`. [Skills documentation](https://antigravity.google/docs/skills/) and [rules](https://antigravity.google/docs/rules/) |
| OpenCode | Documents `.agents/skills` as a project compatibility location. [Skills documentation](https://opencode.ai/docs/skills/) |

## Skills and provenance

| Skill | Use | Source |
| --- | --- | --- |
| `vercel-react-best-practices` | React and Next.js performance and component patterns | [Vercel snapshot](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97/skills/react-best-practices) |
| `web-design-guidelines` | Accessibility and UI review | [Vercel snapshot](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97/skills/web-design-guidelines) |
| `frontend-design` | Visual direction, responsive layouts and motion | [Anthropic snapshot](https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design) |
| `supabase-postgres-best-practices` | PostgreSQL indexing, query performance and access controls when PostgreSQL is in scope | [Supabase snapshot](https://github.com/supabase/agent-skills/tree/c9be0e931b7930f7d02126d04774d904c381e7d7/skills/supabase-postgres-best-practices) |
| `node-api-engineering` | Express and Socket.io contracts, validation, uploads and defensive review | Workspace skill grounded in Express and OWASP guidance |
| `webapp-quality` | Unit, API and Playwright testing and debugging | Workspace skill grounded in Playwright documentation |
| `database-change-review` | Mongoose changes and version-aware PostgreSQL and Prisma migration review | Workspace skill grounded in MongoDB and Prisma guidance |
| `webapp-release` | GitHub CI, Docker, Vercel and backend release verification | Workspace skill grounded in GitHub, Docker and Vercel documentation |

The upstream folders are pinned snapshots. Vercel's React folder uses the frontmatter name for its installed directory. Updates should preserve referenced files and licenses and be reviewed for new runtime requirements.

## Skills to consider when prerequisites exist

- [Prisma skills](https://github.com/prisma/skills) for the chosen ORM major and provider if the application adopts Prisma. The current application uses Mongoose.
- [Anthropic webapp-testing](https://github.com/anthropics/skills/tree/main/skills/webapp-testing) if Python Playwright becomes part of the local toolchain. The workspace quality skill works with the project's selected runner.
- [Official Next.js workflow skills](https://nextjs.org/docs/app/guides/ai-agents) if a Next.js app is added. The current frontend uses Vite.
