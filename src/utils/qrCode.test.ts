import test from 'node:test';
import assert from 'node:assert/strict';
import { generateQrMatrix } from './qrCode';

test('generateQrMatrix selects appropriate QR version and renders finder patterns', () => {
  const shortQr = generateQrMatrix('Bearer abcdefghijklmnopqrstuvwxyz1234567890');
  assert.equal(shortQr.version, 3);
  assert.equal(shortQr.size, 29);
  assert.equal(shortQr.modules.length, 29);
  assert.equal(shortQr.modules[0].length, 29);

  // Top-left finder pattern center (3,3) is dark, ring (1,1) is light, border (0,0) is dark
  assert.equal(shortQr.modules[0][0], true);
  assert.equal(shortQr.modules[1][1], false);
  assert.equal(shortQr.modules[3][3], true);

  // Dark module at (size - 8, 8) is always true per ISO/IEC 18004
  assert.equal(shortQr.modules[shortQr.size - 8][8], true);
});

test('generateQrMatrix handles full mobile setup URLs cleanly (version 5-7)', () => {
  const url =
    'https://huji-otp-relay.personal-relay.workers.dev/setup#token=aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zA_1234567890';
  const qr = generateQrMatrix(url);
  assert.ok(qr.version >= 5 && qr.version <= 7);
  assert.equal(qr.size, qr.version * 4 + 17);
  assert.equal(qr.modules[0][qr.size - 1], true);
  assert.equal(qr.modules[qr.size - 1][0], true);
});
