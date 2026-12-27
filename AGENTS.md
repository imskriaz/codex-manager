# Repository rules

- Work end to end through the normal user entry point. Trace the full path from the UI to the service, storage, and external process, then verify the result.
- Base conclusions on real evidence. Run the relevant tests, type checks, builds, and live integration checks when available. State anything not directly verified.
- Do not report a fix as complete from source inspection alone. Include the exact validation performed and any remaining environment-dependent step.
- After verifying each fix, record the relevant log findings, then use Codex Manager’s Clear System Log action and verify that previous entries are gone. Keep logging enabled so the next investigation starts with fresh entries.

- Always bump the package version for each completed release or user-requested install/restart. Keep package.json and package-lock.json synchronized.
