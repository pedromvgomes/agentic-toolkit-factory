import { HttpClient, type HttpFetch } from '@vipengele/ts-core-http'
import { createOpenApiClient, type FromOpenApiTypescript, type OpenApiClient } from '@vipengele/ts-core-openapi-client'
import type { Host } from '../host/index.ts'
import type { paths } from './contract.ts'

export type Api = OpenApiClient<FromOpenApiTypescript<paths>>

/**
 * Gives the client of the daemon the host names, asked at each call. Rejects where there is none, and
 * sends nothing.
 */
export function connector(host: Host, fetch?: HttpFetch): () => Promise<Api> {
  return async () => {
    const connection = await host.connection()
    if (!connection) throw new Error('The Factory cannot be reached.')
    const http = HttpClient.builder().baseUrl(connection.address)
    if (connection.credential) http.header('authorization', `Bearer ${connection.credential}`)
    if (fetch) http.fetch(fetch)
    return createOpenApiClient<FromOpenApiTypescript<paths>>(http.build())
  }
}
