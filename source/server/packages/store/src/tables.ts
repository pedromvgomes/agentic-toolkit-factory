// Who writes each table. Every table of a migration has one writer here, and only that writer's code,
// src/<writer>.ts and src/<writer>/, holds statements that write it.

export type Writer = "api" | "github-sync" | "sessions";

/** The writers of each database, by its folder under migrations/. */
export const databases: Record<"github" | "factory", readonly Writer[]> = {
  github: ["github-sync"],
  factory: ["api", "sessions"],
};

/** Table name, in lower case, to its writer. */
export const tables: Record<string, Writer> = {};
