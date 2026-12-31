# UI copy

Do not add persistent explanatory captions, speculative interpretations, or code branches just to display them. Use concise labels and existing on-demand field help. Keep actionable errors and necessary safety warnings visible.

# Tests

- Name the regression a test would catch. Look for an existing case first and extend it when the setup and behavior match.
- Cover rule variations with table-driven unit tests. Use component tests for user actions and requests. Reserve Chrome E2E for behavior that depends on real browser APIs, layout, persistence or communication across contexts.
- Keep each scenario independently runnable. Share fixture setup and teardown, and wait for observable outcomes or advance a fake clock.
- Check the request and the visible result when a mock can report success for an incorrect action. For bug fixes, verify the test fails for the original bug and passes after the fix.
- When pruning tests, retain distinct failure paths, especially vault locking, account isolation, privacy, retries and data loss. Verify the remaining checks can catch a representative mistake.
