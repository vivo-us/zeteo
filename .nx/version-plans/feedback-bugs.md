---
zeteo: patch
---

The Azure SQL login check no longer reports a temporal history table as writable: SQL Server refuses every `INSERT`, `UPDATE` and `DELETE` on one while system versioning is on, whatever the grants say. `ALTER`, `CONTROL` and `TAKE OWNERSHIP` on it are still reported. In the admin UI, a saved query card gives a long title its own line, with the source and the "Available for dashboards" badge below it, and a dashboard panel too narrow for its header folds the editor's actions into a "Panel actions" menu, so saving and removing a panel stay reachable at any size.
