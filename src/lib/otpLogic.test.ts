import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EphemeralOtpStore,
  HUJI_SENDER_ID,
  OTP_TTL_MS,
  extractBearerToken,
  extractSmsMessageBody,
  getRemainingTtlSeconds,
  isOtpFresh,
  isValidUserToken,
  parseHujiOtp,
} from './otpLogic';

test('parseHujiOtp extracts 6-digit code from exact HUJI SMS template', () => {
  const result = parseHujiOtp(
    'Please use the following code: 210250, the code is valid for 2 minutes'
  );
  assert.equal(result.code, '210250');
  assert.equal(result.matchedBy, 'primary');
});

test('parseHujiOtp handles case-insensitive and extra whitespace variations', () => {
  const result = parseHujiOtp(
    '  please USE the following CODE:   849102, valid for 2 minutes  '
  );
  assert.equal(result.code, '849102');
  assert.equal(result.matchedBy, 'primary');
});

test('parseHujiOtp uses fallback regex ONLY when sender is HUJI-OTP or contextVerified is true', () => {
  const unverified = parseHujiOtp('Your verification number is 551209 today.');
  assert.equal(unverified.code, null);
  assert.equal(unverified.matchedBy, 'none');

  const verifiedBySender = parseHujiOtp('Your verification number is 551209 today.', {
    sender: HUJI_SENDER_ID,
  });
  assert.equal(verifiedBySender.code, '551209');
  assert.equal(verifiedBySender.matchedBy, 'fallback');

  const verifiedByFlag = parseHujiOtp('Code 903114', { contextVerified: true });
  assert.equal(verifiedByFlag.code, '903114');
  assert.equal(verifiedByFlag.matchedBy, 'fallback');
});

test('parseHujiOtp rejects non-6-digit codes and empty strings', () => {
  assert.equal(parseHujiOtp('').code, null);
  assert.equal(parseHujiOtp('Please use the following code: 12345').code, null);
  assert.equal(parseHujiOtp('Code 1234567', { sender: HUJI_SENDER_ID }).code, null);
});

test('TTL freshness enforces strict 120-second limit', () => {
  const t0 = 1_700_000_000_000;
  assert.equal(isOtpFresh(t0, t0), true);
  assert.equal(isOtpFresh(t0, t0 + 60_000), true);
  assert.equal(isOtpFresh(t0, t0 + OTP_TTL_MS), true);
  assert.equal(isOtpFresh(t0, t0 + OTP_TTL_MS + 1), false);
  assert.equal(isOtpFresh(t0, t0 - 1), false);
  assert.equal(getRemainingTtlSeconds(t0, t0 + 30_000), 90);
  assert.equal(getRemainingTtlSeconds(t0, t0 + 121_000), 0);
});

test('Bearer token validation enforces minimum entropy length and safe alphabet', () => {
  const goodToken = 'aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zA_1234567890';
  assert.equal(isValidUserToken(goodToken), true);
  assert.equal(extractBearerToken(`Bearer ${goodToken}`), goodToken);
  assert.equal(extractBearerToken('Bearer short'), null);
  assert.equal(extractBearerToken('Basic abcdefghijklmnopqrstuvwxyz1234567890'), null);
  assert.equal(extractBearerToken('Bearer has spaces in token 12345678901234567890'), null);
});

test('EphemeralOtpStore enforces one-time read, 120s TTL, and user isolation', () => {
  const store = new EphemeralOtpStore();
  const t0 = 1_700_000_000_000;

  store.setOtp('hash_user_a', '210250', t0);
  store.setOtp('hash_user_b', '998877', t0);

  // User A gets their own code exactly once
  const firstRead = store.consumeOtp('hash_user_a', t0 + 5_000);
  assert.equal(firstRead?.code, '210250');

  // Second read immediately returns null (one-time deletion)
  const secondRead = store.consumeOtp('hash_user_a', t0 + 6_000);
  assert.equal(secondRead, null);

  // User B's expired OTP (>120s) is discarded and never returned
  const expiredRead = store.consumeOtp('hash_user_b', t0 + OTP_TTL_MS + 1);
  assert.equal(expiredRead, null);

  // Test ping round-trip and one-time consumption
  store.recordTestPing('hash_user_a', 'iPhone Shortcuts', t0);
  const ping = store.consumeTestPing('hash_user_a', t0 + 2_000);
  assert.equal(ping?.source, 'iPhone Shortcuts');
  assert.equal(store.consumeTestPing('hash_user_a', t0 + 3_000), null);
});

test('extractSmsMessageBody accepts both lowercase message and capitalized Message keys', () => {
  assert.equal(
    extractSmsMessageBody({ message: 'Please use the following code: 210250' }),
    'Please use the following code: 210250'
  );
  assert.equal(
    extractSmsMessageBody({ Message: 'Please use the following code: 445566' }),
    'Please use the following code: 445566'
  );
  assert.equal(
    extractSmsMessageBody({ message: 'lower wins', Message: 'upper fallback' }),
    'lower wins'
  );
  assert.equal(extractSmsMessageBody({}), null);
  assert.equal(extractSmsMessageBody({ Message: 123456 }), null);
});

test('extractBearerToken handles case-insensitive Bearer scheme', () => {
  const token = 'zY9xW8vU7tS6rQ5pO4nM3lK2jI1hG0fE_12345678';
  assert.equal(extractBearerToken(`bearer ${token}`), token);
  assert.equal(extractBearerToken(`BEARER ${token}`), token);
});
