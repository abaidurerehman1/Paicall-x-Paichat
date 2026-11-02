/**
 * Raw SQL with timestamps in UTC, whatever the server's time zone.
 *
 * Columns are `timestamp` (without time zone) holding UTC. node-postgres by default sends a
 * JS Date as local time and reads `timestamp` as local time, which shifts values by the
 * server's UTC offset and breaks comparisons with now() in SQL. This sends Dates as ISO (UTC)
 * strings, reads `timestamp` as UTC and `date` as "YYYY-MM-DD". Drizzle queries already do this.
 */
import pg from "pg";

const utcTypes = {
  getTypeParser: ((oid: number, format?: "text" | "binary") => {
    if (oid === pg.types.builtins.TIMESTAMP) return (v: string) => new Date(`${v.replace(" ", "T")}Z`);
    if (oid === pg.types.builtins.DATE) return (v: string) => v;
    return pg.types.getTypeParser(oid, format as "text");
  }) as typeof pg.types.getTypeParser,
};

type Queryable = { query: (config: pg.QueryConfig) => Promise<pg.QueryResult<any>> };

export function utcQuery(db: Queryable, text: string, values?: unknown[]): Promise<pg.QueryResult<any>> {
  return db.query({ text, values: values?.map((v) => (v instanceof Date ? v.toISOString() : v)), types: utcTypes } as pg.QueryConfig);
}
