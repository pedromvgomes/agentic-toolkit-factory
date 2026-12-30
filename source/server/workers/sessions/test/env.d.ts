// What the tests use of the module workerd gives them. The types of @cloudflare/workers-types declare the
// same globals as those of Node.js, so they are not loaded.
declare module "cloudflare:workers" {
  type Database = import("@agtk-factory/store").ReadDatabase & { exec(query: string): Promise<unknown> };

  export const env: {
    GITHUB_DB: Database;
    FACTORY_DB: Database;
  };
  export const exports: { default: { fetch(url: string, init?: RequestInit): Promise<Response> } };
}
