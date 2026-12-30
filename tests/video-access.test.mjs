import test from 'node:test'
import assert from 'node:assert/strict'
import { mauritiusToday, playablePackageIds, playableChapterIds } from '../lib/video-access.ts'

const today = '2026-08-15'
const video = { package_id: 'video', valid_from: null, valid_until: null }
const live = { ...video, package_id: 'live', subscription_type: 'live' }
const past = { ...live, package_id: 'july', valid_until: '2026-07-31' }

test('video access includes the last paid day and excludes future and expired packages', () => {
  assert.equal(mauritiusToday(Date.parse('2026-08-14T20:00:00Z')), today)
  assert.deepEqual(playablePackageIds([{ ...video, valid_until: today }], today), ['video'])
  assert.deepEqual(playablePackageIds([{ ...video, valid_from: '2026-09-01' }, { ...video, valid_until: '2026-08-14' }], today), [])
})

test('paid live months stay playable only while live membership is current', () => {
  assert.deepEqual(playablePackageIds([past], today), [])
  assert.deepEqual(playablePackageIds([past, live], today), ['july', 'live'])
  assert.deepEqual(playablePackageIds([past, video], today), ['video'])
})

test('cards unlock only linked chapters for active students', async () => {
  const client = { from: () => ({ select: () => ({ in: (_, ids) => ({
    data: ids.map(id => ({ chapter_id: id === 'video' ? 'a' : 'b' })),
  }) }) }) }
  assert.deepEqual(await playableChapterIds(client, [live], true), ['b'])
  assert.deepEqual(await playableChapterIds(client, [video, live], true), ['a','b'])
  assert.deepEqual(await playableChapterIds(client, [video], false), [])
  assert.deepEqual(await playableChapterIds(client, [], true), [])
})
