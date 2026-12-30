// The reads of both databases, open to every Worker. A read takes the database it reads, GITHUB_DB or
// FACTORY_DB, as its first argument, and writes nothing.

/** What a read calls of a database. */
export interface ReadDatabase {
  prepare(query: string): { all<Row>(): Promise<{ results: Row[] }> };
}

/** The names of the database's tables. */
export async function tableNames(database: ReadDatabase): Promise<string[]> {
  const { results } = await database
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
    .all<{ name: string }>();
  return results.map(({ name }) => name);
}
