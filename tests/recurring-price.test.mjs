import test from 'node:test'
import assert from 'node:assert/strict'
import { recurringGrades, recurringPrice } from '../lib/recurring-price.ts'

test('renew at the current price, including decreases and authorised increases', () => {
  for (const price of [350, '425.50', 500]) {
    assert.deepEqual(recurringPrice(price, '500'), { amount: Number(price), issue: null })
  }
})

test('show the full increase but block charges above the card limit', () => {
  const result = recurringPrice(550, 500)
  assert.equal(result.amount, 550)
  assert.match(result.issue, /authorisation/)
})

test('never charge a stale amount for missing, invalid or zero prices or limits', () => {
  for (const invalid of [null, undefined, 0, -1, Infinity, 'invalid']) {
    assert.ok(recurringPrice(invalid, 500).issue)
    assert.ok(recurringPrice(500, invalid).issue)
  }
})

test('apply a grade change to all its students and leave other grades alone', () => {
  const a = { id: 'a', live_subscription_price: 400 }
  const b = { id: 'b', live_subscription_price: 300 }
  const row = (student_id, grade) => ({ student_id, package: { grade } })
  const rows = [row('1', a), row('1', a), row('2', a), row('3', b)]
  const prices = () => [...recurringGrades(rows).values()].map(g => recurringPrice(g.live_subscription_price, 500).amount)
  assert.deepEqual(prices(), [400, 400, 300])
  a.live_subscription_price = 450
  assert.deepEqual(prices(), [450, 450, 300])
  assert.equal(recurringGrades([...rows, row('1', b)]).get('1'), null)
})
