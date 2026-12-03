---
zeteo: patch
---

The admin UI imports from `react-router`, keeps its styling out of inline `style` and its colours to Kosmeo's tokens, and enforces feature boundaries with ESLint: shared code moved out of the features that cross-imported it. The end-to-end suite is now the `zeteo-e2e` workspace and runs in CI.
