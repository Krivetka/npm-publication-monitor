# Technical diagrams {#app:technical-diagrams}

@fig:logical-schema is the logical schema of the database: 17 tables in three layers. @fig:deployment is the deployment diagram of production: the containers run on one private server and use the PostgreSQL of the host; the full dashboard is reachable in the private network, and the read-only copy has a public address. @tab:containers lists the containers of the Compose stack that a reviewer starts; there the database is a container too.

![Logical schema of the database; the colour shows the block](../../database/logical-schema.svg){#fig:logical-schema}

![Deployment diagram of production: the developer machine, the server with its containers and database, and the external systems](../assets/deployment.svg){#fig:deployment}

Table: Containers of the system {#tab:containers}

| Container | Role | Networks | Health check | Memory limit |
|---|---|---|---|---|
| `db` | PostgreSQL 18; the only state of the system | data | `pg_isready` | 1 GB |
| `migrate` | brings the database to the current structure and exits | data | exit code 0 | none |
| `collector` | reads the change feed into the journal | data, egress | the feed was polled in the last 5 minutes | 256 MB |
| `stage1` | scores every event without the network | data | under 5 000 events behind the journal | 512 MB |
| `stage2` | enriches candidates from external sources | data, egress | the queue is read | 512 MB |
| `popular` | daily list of the 10 000 most popular names | data, egress | the database answers | 256 MB |
| `maintenance` | daily partitions and retention | data | the database answers | 128 MB |
| `web` | REST API, WebSocket, dashboard; port 8090 on the loopback address | data, edge | the HTTP server answers | 256 MB |

The network `data` is internal and has no route to the internet. `migrate` waits for a healthy `db`, and every service waits for `migrate` to end with success. The volume `pgdata` holds the database; the services keep no file.
