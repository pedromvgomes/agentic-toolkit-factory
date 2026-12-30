export const own = `INSERT INTO runs (id) VALUES (?1) ON CONFLICT (id) DO UPDATE SET id = ?1`;
export const other = "UPDATE steps SET done = 1";
export const copy = "insert or ignore into repositories(id) values (?1)";
