import { Link } from '@vipengele/react-ui'
import { isOpenApiUnexpectedAnswerError } from '@vipengele/ts-core-openapi-client'
import type { ReactNode } from 'react'
import { Link as RouterLink } from 'react-router'

const settings = (
  <Link as={RouterLink} to="/settings">
    Settings
  </Link>
)

/** Why an action was refused, in the app's words for a code it knows. An error that is no answer leaves its outcome open. */
export function ActionRefusal({ error }: { error: Error }) {
  return wordsOf(error) ?? 'The Factory cannot be reached, so it is not known whether this was done.'
}

/** Why something could not be read. */
export function ReadRefusal({ error }: { error: Error }) {
  return wordsOf(error) ?? 'The Factory cannot be reached.'
}

/** The words for an answer, or nothing when there was none. */
function wordsOf(error: Error): ReactNode {
  if (!isOpenApiUnexpectedAnswerError(error)) return undefined
  switch (error.problem?.code) {
    case 'forbidden':
      return 'This account is not allowed.'
    case 'unauthorized':
      return 'You are not signed in.'
    case 'repository_not_available':
      return 'The Factory cannot reach this repository. Give its GitHub App access, then try again.'
    case 'github_not_connected':
      return <>GitHub is not connected. Connect it in {settings}.</>
    case 'github_connection_expired':
      return <>The GitHub connection has expired. Renew it in {settings}.</>
    case 'github_unreachable':
      return 'GitHub is not answering, so nothing was changed. Try again later.'
  }
  const { detail, title } = error.problem ?? {}
  if (typeof detail === 'string') return detail
  return typeof title === 'string' ? title : `The Factory answered with an error (${error.status}).`
}
