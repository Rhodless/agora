import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countAttempt, waitMinutes } from '../src/app/api/auth/throttle.ts';
import { excerpt, matches, words } from '../src/app/api/search/text.ts';
import { readAddress, safeReturn, stripDomain } from '../src/components/auth/rules.ts';
import { hashPassword, teamEmail, verifyPassword } from '../src/lib/server/password.ts';

test('teamEmail : seulement @example.com', () => {
  assert.equal(teamEmail('  Hugo.D+test@example.com '), 'hugo.d+test@example.com');
  for (const bad of ['', 'hugo', '@example.com', 'a@gmail.com', 'a@example.com.evil.com', 'a@evil-example.com', 'a@b@example.com', 'a b@example.com', 'a@x.example.com'])
    assert.equal(teamEmail(bad), null, bad);
});

test('mot de passe : sel propre, vérification, compte sans mot de passe', async () => {
  const [a, b] = [await hashPassword('correct horse'), await hashPassword('correct horse')];
  assert.notEqual(a, b);
  assert.equal(await verifyPassword('correct horse', a), true);
  assert.equal(await verifyPassword('Correct horse', a), false);
  assert.equal(await verifyPassword('', null), false);
  assert.equal(await verifyPassword('correct horse', undefined), false);
});

test('ralentisseur : 8 échecs par clé, puis attente, puis oubli', () => {
  const t = 1_000_000;
  for (let i = 0; i < 7; i++) countAttempt(['mail:a', `ip:${i}`], t + i);
  assert.equal(waitMinutes(['mail:a'], t + 10), 0);
  countAttempt(['mail:a', 'ip:9'], t + 10);
  assert.equal(waitMinutes(['mail:a', 'ip:9'], t + 10), 15);
  assert.equal(waitMinutes(['mail:b', 'ip:9'], t + 10), 0);
  assert.equal(waitMinutes(['mail:a'], t + 10 * 60_000), 5);
  assert.equal(waitMinutes(['mail:a'], t + 15 * 60_000 + 10), 0);
});

test('ralentisseur : un mot de passe correct ne compte pas', () => {
  for (let i = 0; i < 20; i++) countAttempt(['mail:c'], 5_000_000)();
  assert.equal(waitMinutes(['mail:c'], 5_000_000), 0);
});

test('recherche : accents, casse, apostrophes, tous les mots', () => {
  assert.ok(matches('L’Œuvre DÉCIDÉE hier', words("l'oeuvre decidee")));
  assert.ok(!matches('décidé', words('décidé demain')));
  assert.deepEqual(words('   '), []);
});

test('extrait : centré sur le terme, coupé aux mots', () => {
  const out = excerpt(`${'avant '.repeat(40)}**Tarifé** ${'après '.repeat(40)}`, words('tarife'));
  assert.ok(out.startsWith('…avant') && out.includes('Tarifé') && out.endsWith('…') && !out.includes('*'));
  assert.equal(excerpt('Court', words('absent')), 'Court');
});

test('adresse saisie : le domaine ne se retire qu’à la fin', () => {
  assert.equal(stripDomain(' Paul@example.com '), 'Paul');
  assert.deepEqual(readAddress('Paul@example.com'), { email: 'paul@example.com' });
  for (const bad of ['', 'paul@example.com.fr', 'paul@gmail.com', 'paul dupont']) assert.ok('error' in readAddress(bad), bad);
});

test('retour après connexion : chemins internes seulement', () => {
  assert.equal(safeReturn('/p/x?vue=double'), '/p/x?vue=double');
  for (const bad of [undefined, ['/a'], 'https://a.fr', '//a.fr', '/\\a.fr', '/\t/a.fr']) assert.equal(safeReturn(bad), '/');
});
