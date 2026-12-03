# Synq agent instructions

- Use one chat per task. Read `handoff.md` first and update it briefly when the task is done.
- Focus on writing and editing code. Read only relevant files and review the targeted diff. Arun handles QA, testing, debugging, dependency installs, and deployment. Ask him to handle any of that work needed to proceed.
- Never open the built-in browser, take screenshots, or use GUI automation tools.
- Run npm builds or start development servers only when Arun explicitly asks.
- Cap tool output at 8,000 tokens per call and use a smaller limit for targeted reads.
- Reply with only the code changes or a one-sentence confirmation. Skip recaps.
