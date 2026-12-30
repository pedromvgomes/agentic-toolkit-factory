import type { components, operations } from "@agtk-factory/contracts/rest-api";
import type { Handler } from "@vipengele/ts-core-httpserver";

type Version = components["schemas"]["Version"];
type Request = { header: NonNullable<operations["getVersion"]["parameters"]["header"]> };

/** Serves getVersion. */
export function getVersion(release: Version): Handler<Request> {
  // Encoding keeps quotes out of the tag and the separator unambiguous.
  const etag = `"${encodeURIComponent(release.version)}:${encodeURIComponent(release.commit)}"`;
  return async (_ctx, { header }) =>
    matches(header["If-None-Match"], etag)
      ? { status: 304, headers: { etag } }
      : { headers: { etag }, body: release };
}

// If-None-Match is a list or `*`, compared weakly (RFC 9110, 13.1.2).
function matches(ifNoneMatch: string | undefined, etag: string): boolean {
  return (
    ifNoneMatch !== undefined &&
    (ifNoneMatch.trim() === "*" || ifNoneMatch.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag))
  );
}
