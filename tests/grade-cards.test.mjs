import test from 'node:test'
import assert from 'node:assert/strict'
import { gradeCards } from '../lib/grade-cards.ts'

function catalogue(restricted, migrated = true) {
  return { from(table) {
    const filters = {}
    return {
      select(columns, options) {
        if (table === 'grades') assert.ok(!columns.includes('videos('))
        if (table === 'videos_catalogue') assert.equal(options.count, 'exact')
        return this
      },
      eq(field, value) { filters[field] = value; return this },
      order() { return this },
      then(resolve) {
        if (table === 'grades') return resolve({ data: [
          { id: 'a', videos: [{ count: restricted ? 1 : 4 }] }, { id: 'b' },
        ] })
        if (table === 'tuition_counts') {
          assert.equal(filters.grade_total, true)
          return resolve(migrated ? { data: [{ grade_id: 'a', videos: 4 }] } : { error: 'missing view' })
        }
        assert.equal(table, 'videos_catalogue')
        assert.equal(filters.is_published, true)
        resolve({ count: filters.grade_id === 'a' ? 4 : 0 })
      },
    }
  }}
}

test('published card counts are independent of viewer access and handle empty grades', async () => {
  for (const restricted of [true, false]) {
    for (const migrated of [true, false]) {
      const cards = await gradeCards(catalogue(restricted, migrated))
      assert.deepEqual(cards.map(card => card.videoCount), [4, 0])
    }
  }
})
