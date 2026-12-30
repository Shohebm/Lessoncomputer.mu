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

import { renewalMonth, priceRenewal } from '../lib/price-renewal.ts'

test('prepay only the first unpaid month including across December', () => {
  const aug = { month: 8, year: 2027 }
  const sept = { month: 9, year: 2027 }
  const now = Date.UTC(2027, 7, 15)
  assert.deepEqual(renewalMonth(aug, [aug], now), sept)
  assert.deepEqual(renewalMonth(aug, [aug, sept], now), { month: 10, year: 2027 })
  assert.deepEqual(renewalMonth({ month: 12, year: 2027 }, [], now), { month: 1, year: 2028 })
  assert.deepEqual(renewalMonth(aug, [], Date.UTC(2027, 8, 30, 21)), { month: 10, year: 2027 })
})

test('offer a replacement only above an active card limit for one recurring grade', async () => {
  const grade = { name: 'Grade 10', live_subscription_price: 1200, live_subscription_enabled: true }
  const data = {
    student_payment_tokens: { max_amount: 1000, updated_at: 'version' },
    student_subscriptions: [{ id: 'sub', is_recurring: true, package: { grade, grade_id: 'g', month: 8, year: 2039 } }],
    subscription_packages: { id: 'next' }
  }
  const db = { from(table) {
    return { select(){return this}, eq(){return this}, maybeSingle(){return this},
      then(resolve){resolve({data:data[table]})} }
  }}
  const offer = await priceRenewal(db,'student')
  assert.equal(offer.packageId, 'next')
  assert.equal(offer.amount, 1200)
  assert.equal(offer.label, 'September 2039')
  grade.live_subscription_price = 900
  assert.equal(await priceRenewal(db,'student'), null)
  grade.live_subscription_price = 1200
  data.student_subscriptions[0].is_recurring = false
  assert.equal(await priceRenewal(db,'student'), null)
  data.student_subscriptions[0].is_recurring = true
  data.student_payment_tokens = null
  assert.equal(await priceRenewal(db,'student'), null)
})
