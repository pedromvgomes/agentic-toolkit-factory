import type { Connection, MockChange } from './host.ts'

/** A call of one of the daemon's own mock routes, which are not of the Factory's contract. */
export async function postMockChange(connection: Connection | null, change: MockChange): Promise<void> {
  const response =
    connection &&
    (await fetch(`${connection.address}/daemon/v1/mock/${change}`, {
      method: 'POST',
      headers: connection.credential ? { authorization: `Bearer ${connection.credential}` } : {},
    }).catch(() => null))
  if (!response) throw new Error('The Factory cannot be reached.')
  if (!response.ok) throw new Error(`The mock data was not changed (${response.status}).`)
}
