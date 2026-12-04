---
zeteo: minor
---

Azure SQL sources can read from the database's read-only replica: the new setting `applicationIntent` (`read-write`, the default, or `read-only`) asks for a read-only session, which Azure SQL sends to the read scale-out replica on Premium, Business Critical and Hyperscale. `POST /v1/sources/{id}/test` reports an Azure SQL source's `updateability` (`READ_ONLY` or `READ_WRITE`), and the admin UI's Azure SQL form has a "Read from" choice and shows where a test landed.
