---
name: review
description: Review the current diff against the project rules
disable-model-invocation: true
---
Review the current changes against the hard rules in AGENTS.md. Check for: `any` types,
unvalidated input, logic inside handlers, hardcoded URLs, missing host-only checks,
whole-file reads of videos, missing tests. Output a table: file, issue, severity, fix.
Do not modify code.
