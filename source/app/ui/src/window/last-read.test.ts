import { expect, test } from 'vitest'
import type { useInbox } from '../api/queries.ts'
import { lastRead } from './last-read.ts'

const now = new Date(2026, 11, 14, 12, 0).getTime()

const inbox = ({ readAt = new Date(2026, 11, 14, 9, 5), reachable = true, isError = false } = {}) =>
  ({
    data: { github: { readAt: readAt.toISOString(), reachable } },
    isError,
    dataUpdatedAt: now,
    errorUpdatedAt: 0,
  }) as unknown as ReturnType<typeof useInbox>

const unread = (isError: boolean) => ({ data: undefined, isError }) as unknown as ReturnType<typeof useInbox>

test.each([
  { name: 'nothing read yet', read: unread(false), failed: [false, true], line: 'Reading…' },
  {
    name: 'a failed first read',
    read: unread(true),
    failed: [false, false],
    line: 'The Factory cannot be reached. Try again',
  },
  {
    name: 'no repositories',
    read: unread(false),
    failed: [true, false],
    line: 'The Factory cannot be reached. Try again',
  },
  { name: 'a read', read: inbox(), failed: [false, false], line: 'Up to date, 09:05' },
  {
    name: 'GitHub silent',
    read: inbox({ reachable: false }),
    failed: [false, false],
    line: 'GitHub is not answering, as of 09:05',
  },
  {
    name: 'a failed later read',
    read: inbox({ isError: true }),
    failed: [false, false],
    line: 'Not updated since 09:05',
  },
  { name: 'failed repositories', read: inbox(), failed: [true, false], line: 'Not updated since 09:05' },
  { name: 'a failed connection', read: inbox(), failed: [false, true], line: 'Not updated since 09:05' },
  {
    name: 'a read of another day',
    read: inbox({ readAt: new Date(2026, 11, 13, 9, 5) }),
    failed: [false, false],
    line: 'Up to date, 13 Dec 09:05',
  },
])('$name gives “$line”', ({ read, failed: [covered, connection], line }) => {
  expect(lastRead(read, covered, connection)).toBe(line)
})
