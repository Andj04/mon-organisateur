import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVault, encryptBytes, decryptBytes } from '../js/crypto.js';
import { legacyImage, hasPhoto } from '../js/images.js';

test('photo chiffrée puis déchiffrée : identique octet pour octet', async () => {
  const { key } = await createVault('une phrase secrète assez longue');
  const original = new Uint8Array(300000).map((_, i) => (i * 31) % 256);
  const enc = await encryptBytes(original, key);
  assert.notDeepEqual(enc.slice(12, 60), original.slice(0, 48));
  const back = await decryptBytes(enc, key);
  assert.deepEqual(back, original);
  const other = await createVault('une autre phrase secrète');
  await assert.rejects(() => decryptBytes(enc, other.key));
});

test('anciennes photos toujours reconnues, nouvelles par identifiant', () => {
  assert.equal(legacyImage('data:image/jpeg;base64,AAAA'), 'data:image/jpeg;base64,AAAA');
  assert.equal(legacyImage('javascript:alert(1)'), '');
  assert.equal(hasPhoto({ imageId: 'abc' }), true);
  assert.equal(hasPhoto({ image: '' }), false);
});
