import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isEmail,
  isPublicDomain,
  isSender,
  joinsByDomain,
  nameFrom,
  readAddress,
  readDomain,
  readDomains,
  serviceByDomain,
  serviceByHost,
  signInChange,
} from './rules.ts';

test('a domain is found in what people paste', () => {
  for (const raw of ['acme.com', ' @Acme.com ', 'jane@acme.com', 'https://www.acme.com/about', 'acme.com.'])
    assert.equal(readDomain(raw), 'acme.com');
  assert.equal(readDomain('mail.acme.co.uk'), 'mail.acme.co.uk');
  assert.equal(readDomain('bücher.de'), 'xn--bcher-kva.de');
  for (const raw of ['', 'acme', 'acme.', '-acme.com', 'acme..com', 'ac me.com', '10.0.0.1', '@'])
    assert.equal(readDomain(raw), null, raw);
});

test('a list is split, without duplicates, and what is wrong is named', () => {
  assert.deepEqual(readDomains('acme.com, @acme.com;acme.fr\nnope'), {
    domains: ['acme.com', 'acme.fr'],
    wrong: ['nope'],
  });
});

test('an address must be in one of the domains', () => {
  assert.deepEqual(readAddress('Jane.Doe', ['acme.com']), { email: 'jane.doe@acme.com' });
  assert.deepEqual(readAddress('jane@acme.fr', ['acme.com', 'acme.fr']), { email: 'jane@acme.fr' });
  assert.deepEqual(readAddress('jane', ['acme.com', 'acme.fr']), { error: 'wrong' });
  assert.deepEqual(readAddress('jane@other.com', ['acme.com']), { error: 'outside' });
  assert.deepEqual(readAddress('jane@any.com', []), { email: 'jane@any.com' });
  assert.deepEqual(readAddress('ja ne', ['acme.com']), { error: 'wrong' });
  assert.deepEqual(readAddress('  ', ['acme.com']), { error: 'empty' });
  // The same answers as `clean_email` on the server.
  for (const v of ['a#b@acme.com', 'a.b+c@acme.com']) assert.ok(isEmail(v), v);
  for (const v of [
    'josé@acme.com',
    'ana@-acme.com',
    'ana@acme.123',
    'a..b@acme.com',
    '.a@acme.com',
    `${'a'.repeat(65)}@acme.com`,
  ])
    assert.ok(!isEmail(v), v);
  assert.ok(isEmail('a@b.co') && !isEmail('a@b') && !isEmail('@b.co') && !isEmail('a@www.b.co/x'));
});

test('a sender may have a name', () => {
  assert.ok(
    isSender('a@b.co') &&
      isSender('Agora <a@b.co>') &&
      !isSender('Agora <a@b>') &&
      !isSender('Agora') &&
      !isSender('a@b.co>'),
  );
});

test('public mail providers are told from companies', () => {
  for (const d of ['gmail.com', 'yahoo.co.uk', 'hotmail.fr', 'web.de']) assert.ok(isPublicDomain(d), d);
  for (const d of ['acme.com', 'live.acme.com', 'gmail.acme.com']) assert.ok(!isPublicDomain(d), d);
});

test('a name is guessed from the address', () => {
  assert.equal(nameFrom('marie.dupont-blanc'), 'Marie Dupont Blanc');
});

test('saving says what it does', () => {
  const none = { mode: 'none', domains: [], join: 'invite', emailCodes: false } as const;
  const team = { mode: 'email', domains: ['a.com', 'b.com'], join: 'invite', emailCodes: false } as const;
  const as = (s: typeof none | typeof team) => ({ ...s, domains: [...s.domains] as string[] });
  assert.equal(signInChange(as(none), as(none)), null);
  assert.equal(signInChange(as(none), as(team)), 'on');
  assert.equal(signInChange(as(team), as(none)), 'off');
  assert.equal(signInChange(as(team), { ...as(team), domains: ['b.com', 'a.com'] }), null);
  assert.equal(signInChange(as(team), { ...as(team), join: 'domain' }), 'edit');
});

test('a domain opens the door only while codes can be sent', () => {
  const s = { mode: 'email', domains: ['a.com'], join: 'domain', emailCodes: true } as const;
  assert.ok(joinsByDomain({ ...s, domains: [...s.domains] }));
  assert.ok(!joinsByDomain({ ...s, domains: [...s.domains], emailCodes: false }));
  assert.ok(!joinsByDomain({ ...s, domains: [...s.domains], join: 'invite' }));
});

test('mail services are known by host, and by domain only when it is theirs', () => {
  assert.equal(serviceByHost('SMTP.gmail.com ')?.id, 'google');
  assert.equal(serviceByDomain('gmail.com')?.id, 'google');
  assert.equal(serviceByDomain('acme.com'), undefined);
});
