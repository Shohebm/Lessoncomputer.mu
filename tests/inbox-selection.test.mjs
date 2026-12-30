import test from 'node:test'
import assert from 'node:assert/strict'
import { deleteInboxThreads } from '../lib/inbox-selection.ts'

test('deletes only checked conversations from different senders', async () => {
  const selected = ['a', 'c']
  const deleted = await deleteInboxThreads(selected, async batch => {
    assert.deepEqual(batch, selected)
    return { data: batch.map(id => ({ id })), error: null }
  })
  assert.deepEqual([...deleted], selected)
})

test('an empty selection issues no delete', async () => {
  let called = false
  await deleteInboxThreads([], async () => { called = true })
  assert.equal(called, false)
})

test('only confirmed deletions count if the database refuses or misses a row', async () => {
  const deleted = await deleteInboxThreads(['a','b'], async () => ({ data: [{ id: 'a' }], error: null }))
  assert.deepEqual([...deleted], ['a'])
  assert.equal((await deleteInboxThreads(['a'], async () => ({ data: null, error: 'denied' }))).size, 0)
})

test('a network failure on a large selection preserves confirmed progress', async () => {
  const ids = Array.from({ length: 201 }, (_, i) => String(i))
  let calls = 0
  const deleted = await deleteInboxThreads(ids, async batch => {
    if (++calls === 2) throw new Error('offline')
    return { data: batch.map(id => ({ id })), error: null }
  })
  assert.equal(calls, 2)
  assert.deepEqual([...deleted], ids.slice(0,80))
})
