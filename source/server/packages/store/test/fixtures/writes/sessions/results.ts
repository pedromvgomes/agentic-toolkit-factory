export const own = 'REPLACE INTO "steps" (id) VALUES (?1)';
export const other = "UPDATE OR IGNORE runs AS r SET id = ?1";
export const dynamic = (table: string) => `DELETE FROM ${table}`;
