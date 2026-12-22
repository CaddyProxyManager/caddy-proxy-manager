/**
 * The SQLite half of docker/cpm4-upgrade, compiled into that image. `source` prints the file
 * DATABASE_URL names if it still has to move, or nothing; `copy` moves it into POSTGRES_*.
 */
import { hideBin } from "yargs/helpers";
import { databaseDialect, resolveSqlitePath } from "../src/lib/db/dialect";
import { runCopyCli } from "../src/lib/migration/sqlite-to-postgres-cli";

const [command, ...rest] = hideBin(process.argv);

if (command === "source") {
  // Already moved reads as postgres, the same way the server decides it.
  if (databaseDialect(process.env) === "sqlite") {
    const path = resolveSqlitePath(process.env.DATABASE_URL?.trim() ?? "");
    if (path !== ":memory:") console.log(path);
  }
} else if (command === "copy") {
  process.exit(await runCopyCli(["--mark-moved", ...rest]));
} else {
  console.error("usage: cpm4-sqlite source|copy");
  process.exit(2);
}
