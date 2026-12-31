import assert from 'node:assert/strict'
import test from 'node:test'

import { checkMessage } from './check.ts'

const STOP = [
  'Send your OTP now to reactivate your account.',
  'Transfer your money to a safe account immediately.',
  'You have won a scholarship. Pay a processing fee of N20,000 today.',
  'Invest N50,000 and get N500,000 in 7 days.',
  'Guaranteed returns on every deposit.',
]
for (const message of STOP) {
  test(`STOP: ${message}`, () => assert.equal(checkMessage(message).verdict, 'STOP'))
}

for (const message of ['Lunch is at 2pm.', 'Never share your OTP with anyone.', 'This scholarship has no application fee.']) {
  test(`no warning: ${message}`, () => assert.equal(checkMessage(message).verdict, 'NO_WARNING_SIGNS'))
}

test('does not echo a secret back', () => {
  assert.doesNotMatch(checkMessage('My OTP is 482193.').redactedText, /482193/)
})
