---
zeteo: major
---

The integration suite runs against a real Tereo 0.9.1, and `TEREO_TEST_MODE` is replaced by `TEST_HOOKS`, a narrow switch for the tests' own server (refused in production). **Breaking for a development setup:** `TEREO_URL`, `TEREO_CLIENT_ID`, `TEREO_CLIENT_SECRET` and `REQUEST_HANDLER_KEY` are now always required, and a development `.env` with `TEREO_TEST_MODE=true` no longer starts; point it at a running Tereo. Zeteo's `test-token-…` acceptance is gone.
