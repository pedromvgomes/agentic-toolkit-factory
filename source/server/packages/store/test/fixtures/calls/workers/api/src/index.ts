export const run = (db: any) => db.prepare("SELECT 1").first();
export const all = (db: any) => db.batch([]);
export const bracket = (db: any) => db["prepare"]("SELECT 1");
