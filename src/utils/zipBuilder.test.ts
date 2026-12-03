import test from 'node:test';
import assert from 'node:assert/strict';
import { buildZipArchive, crc32 } from './zipBuilder';

test('crc32 matches standard IEEE 802.3 checksum for "123456789"', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(crc32(bytes), 0xcbf43926);
});

test('buildZipArchive produces valid PKWARE headers and embeds entries cleanly', () => {
  const archive = buildZipArchive([
    { path: 'README.md', content: '# HUJI Auto-OTP\n' },
    { path: 'chrome-extension/manifest.json', content: '{"manifest_version":3}' },
  ]);

  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  // Local file header signature at byte 0
  assert.equal(view.getUint32(0, true), 0x04034b50);
  // EOCD signature at end - 22 bytes
  assert.equal(view.getUint32(archive.length - 22, true), 0x06054b50);
  // Entry count in EOCD
  assert.equal(view.getUint16(archive.length - 12, true), 2);

  const decoded = new TextDecoder().decode(archive);
  assert.ok(decoded.includes('README.md'));
  assert.ok(decoded.includes('chrome-extension/manifest.json'));
  assert.ok(decoded.includes('{"manifest_version":3}'));
});
