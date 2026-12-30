import test from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { tuitionOrder } from '../lib/tuition-order.ts'

for (const table of ['documents', 'revision_notes']) {
  for (const migrated of [false, true]) {
    test(`${table} retain chapter assignments with migration 077 ${migrated ? 'applied' : 'pending'}`, async () => {
      const urls = []
      const rows = [{ id: 'first', chapter_id: 'alpha' }, { id: 'second', chapter_id: 'beta' }]
      const db = createClient('https://example.invalid', 'test', {
        global: { fetch: async url => {
          const params = new URL(url).searchParams
          urls.push(params)
          if (!migrated && ['select', 'order'].some(key => params.get(key).includes('order_index'))) {
            return Response.json({ code: '42703', message: `column ${table}.order_index does not exist` }, { status: 400 })
          }
          return Response.json(rows)
        } },
      })
      const result = await tuitionOrder(ordered => db.from(table)
        .select('id,chapter_id' + (ordered ? ',order_index' : '')).eq('grade_id', 'grade'))
      assert.deepEqual(result.data, rows)
      assert.equal(urls.length, migrated ? 1 : 2)
      assert.ok(urls.every(params => params.get('grade_id') === 'eq.grade'))
      assert.equal(urls.at(-1).get('order'), migrated ? 'order_index.asc,created_at.desc,id.asc' : 'created_at.desc,id.asc')
    })
  }
}

test('permission errors are surfaced without retry', async () => {
  let calls = 0
  const error = { code: '42501', message: 'permission denied' }
  const result = await tuitionOrder(() => {
    calls++
    return { order() { return this }, error, data: null }
  })
  assert.equal(result.error, error)
  assert.equal(calls, 1)
})
