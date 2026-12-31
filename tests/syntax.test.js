import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// Une seule erreur de syntaxe dans un fichier suffit à empêcher l'application de démarrer (page blanche).
const files = [
  ...readdirSync('js').filter((f) => f.endsWith('.js')).map((f) => 'js/' + f),
  ...readdirSync('api').filter((f) => f.endsWith('.js')).map((f) => 'api/' + f),
  'sw.js',
];

test('tous les fichiers de l\'application sont lisibles (syntaxe)', () => {
  const broken = [];
  for (const f of files) {
    try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); } catch (e) { broken.push(`${f} : ${String(e.stderr).split('\n').slice(0, 5).join(' ')}`); }
  }
  assert.deepEqual(broken, []);
});
