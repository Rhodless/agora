import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOutside, passwordLevel, readAddress, readCode, safeReturn, stripDomain } from './rules.ts';

test('the domain is only stripped at the end, and only when there is one', () => {
  assert.equal(stripDomain(' Ana@ACME.com ', ['acme.com']), 'Ana');
  assert.equal(stripDomain('ana@acme.com.evil.com', ['acme.com']), 'ana@acme.com.evil.com');
  assert.equal(stripDomain('ana@acme.com', ['acme.com', 'acme.fr']), 'ana@acme.com');
  assert.equal(stripDomain('ana@undefined', []), 'ana@undefined');
});

test('one domain: the name is enough, a full address works', () => {
  for (const ok of ['Ana', 'ana@acme.com', ' ANA@Acme.com '])
    assert.deepEqual(readAddress(ok, ['acme.com']), { email: 'ana@acme.com', outside: false });
  assert.deepEqual(readAddress('  ', ['acme.com']), { error: 'missing' });
  assert.deepEqual(readAddress('ana@gmail.com', ['acme.com']), { email: 'ana@gmail.com', outside: true });
  assert.deepEqual(readAddress('ana@acme.com.evil.com', ['acme.com']), {
    email: 'ana@acme.com.evil.com',
    outside: true,
  });
  assert.deepEqual(readAddress('ana@mail.acme.com', ['acme.com']), { email: 'ana@mail.acme.com', outside: true });
  for (const bad of ['ana smith', 'a@b@acme.com', '@acme.com', 'ana@', 'Ana <ana@acme.com>'])
    assert.deepEqual(readAddress(bad, ['acme.com']), { error: 'format' }, bad);
});

test('several domains, or none: a full address is expected', () => {
  const domains = ['acme.com', 'acme.fr'];
  assert.deepEqual(readAddress('ana@acme.fr', domains), { email: 'ana@acme.fr', outside: false });
  assert.deepEqual(readAddress('ana', domains), { error: 'format' });
  assert.deepEqual(readAddress('ana@acme.de', domains), { email: 'ana@acme.de', outside: true });
  assert.deepEqual(readAddress('ana@anything.org', []), { email: 'ana@anything.org', outside: false });
  assert.deepEqual(readAddress("o'neil+test@anything.org", []), { email: "o'neil+test@anything.org", outside: false });
});

test('only an address outside every listed domain is told that no code may come', () => {
  assert.equal(isOutside('ana@gmail.com', ['acme.com', 'acme.fr']), true);
  assert.equal(isOutside('ana@acme.fr', ['acme.com', 'acme.fr']), false);
  assert.equal(isOutside('ana@gmail.com', []), false);
  assert.equal(isOutside('', ['acme.com']), false);
});

test('code: whatever was pasted around the digits goes away', () => {
  assert.equal(readCode('123 456'), '123456');
  assert.equal(readCode('Code: 123-456.'), '123456');
  assert.equal(readCode('１２３４５６'), '123456');
  assert.equal(readCode('12345678'), '123456');
  assert.equal(readCode('abc'), '');
});

test('return after signing in: paths of this app only', () => {
  assert.equal(safeReturn('/p/x?view=split'), '/p/x?view=split');
  for (const bad of [undefined, null, ['/a'], 'https://a.fr', '//a.fr', '/\\a.fr', '/\t/a.fr'])
    assert.equal(safeReturn(bad), '/');
});

test('password level', () => {
  assert.equal(passwordLevel('', 10).level, 0);
  assert.equal(passwordLevel('short', 10).text, 'short');
  assert.equal(passwordLevel('aaaaaaaaaaaaaaaaaaaa', 10).text, 'guessable');
  assert.equal(passwordLevel('correct horse', 10).level, 2);
  assert.equal(passwordLevel('correct horse battery', 10).level, 3);
  assert.equal(passwordLevel('Correct-horse1', 10).level, 3);
});
