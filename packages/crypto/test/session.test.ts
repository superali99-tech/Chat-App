import { describe, it, expect } from 'vitest';
import {
  generateIdentity, generateSignedPreKey, generateOneTimePreKeys, initiateSession, encrypt, decrypt, emptyRecord,
  utf8, fromUtf8, SessionRecord, PreKeyBundle, IdentityKeyPair, KeyPair, CryptoError, Envelope,
  createSenderKey, distribution, fromDistribution, groupEncrypt, groupDecrypt,
  safetyNumber, seal, openSealed, generateDH, encryptFile, decryptFile, encryptBackup, decryptBackup, generateRecoveryKey,
  toB64, fromB64, randomBytes,
} from '../src/index.js';

function makeDevice() {
  const identity = generateIdentity();
  const spk = generateSignedPreKey(identity, 1);
  const otks = generateOneTimePreKeys(1, 5);
  const otkMap = new Map<number, KeyPair>(otks.map((k) => [k.id, k.keyPair]));
  const provider = {
    signedPreKey: (id: number) => (id === spk.id ? spk.keyPair : undefined),
    oneTimePreKey: (id: number) => otkMap.get(id),
  };
  const bundle = (withOtk = true): PreKeyBundle => {
    const first = withOtk ? [...otkMap.entries()][0] : undefined;
    return {
      identityKey: identity.dh.pub, signingKey: identity.sign.pub, identitySig: identity.binding,
      signedPreKeyId: spk.id, signedPreKey: spk.keyPair.pub, signedPreKeySig: spk.signature,
      oneTimePreKeyId: first?.[0], oneTimePreKey: first?.[1].pub,
    };
  };
  return { identity, provider, bundle, otkMap };
}

type Dev = ReturnType<typeof makeDevice>;
function send(rec: SessionRecord, text: string) {
  const r = encrypt(rec, utf8(text));
  return r;
}
function recv(dev: Dev, rec: SessionRecord, env: Envelope) {
  const r = decrypt(rec, dev.identity, dev.provider, env);
  if (r.usedOneTimePreKeyId !== undefined) dev.otkMap.delete(r.usedOneTimePreKeyId);
  return r;
}

describe('base64', () => {
  it('roundtrips', () => {
    for (let n = 0; n < 50; n++) {
      const b = randomBytes(n);
      expect(fromB64(toB64(b))).toEqual(b);
    }
  });
});

describe('X3DH + Double Ratchet', () => {
  it('establishes a session and exchanges messages both ways', () => {
    const alice = makeDevice();
    const bob = makeDevice();
    let aRec: SessionRecord = { current: initiateSession(alice.identity, bob.bundle()), previous: [] };
    let bRec = emptyRecord();

    const m1 = send(aRec, 'Hallo Bob'); aRec = m1.record;
    expect(m1.envelope.type).toBe(1);
    const m2 = send(aRec, 'Bist du da?'); aRec = m2.record;
    expect(m2.envelope.type).toBe(1);

    const r1 = recv(bob, bRec, m1.envelope); bRec = r1.record;
    expect(fromUtf8(r1.plaintext)).toBe('Hallo Bob');
    expect(r1.newSession).toBe(true);
    expect(r1.usedOneTimePreKeyId).toBe(1);
    const r2 = recv(bob, bRec, m2.envelope); bRec = r2.record;
    expect(fromUtf8(r2.plaintext)).toBe('Bist du da?');
    expect(r2.newSession).toBe(false);

    const b1 = send(bRec, 'Ja!'); bRec = b1.record;
    expect(b1.envelope.type).toBe(2);
    const ra = recv(alice, aRec, b1.envelope); aRec = ra.record;
    expect(fromUtf8(ra.plaintext)).toBe('Ja!');

    // after reply, alice no longer sends prekey messages
    const m3 = send(aRec, 'Super'); aRec = m3.record;
    expect(m3.envelope.type).toBe(2);
    expect(fromUtf8(recv(bob, bRec, m3.envelope).plaintext)).toBe('Super');
  });

  it('handles out-of-order and lost messages', () => {
    const alice = makeDevice();
    const bob = makeDevice();
    let aRec: SessionRecord = { current: initiateSession(alice.identity, bob.bundle(false)), previous: [] };
    let bRec = emptyRecord();
    const msgs: Envelope[] = [];
    for (let i = 0; i < 10; i++) { const r = send(aRec, `m${i}`); aRec = r.record; msgs.push(r.envelope); }
    // deliver 0, then 5, then 2, skip 3 forever
    let r = recv(bob, bRec, msgs[0]); bRec = r.record; expect(fromUtf8(r.plaintext)).toBe('m0');
    r = recv(bob, bRec, msgs[5]); bRec = r.record; expect(fromUtf8(r.plaintext)).toBe('m5');
    r = recv(bob, bRec, msgs[2]); bRec = r.record; expect(fromUtf8(r.plaintext)).toBe('m2');
    // ping-pong several rounds
    for (let round = 0; round < 5; round++) {
      const b = send(bRec, `b${round}`); bRec = b.record;
      const x = recv(alice, aRec, b.envelope); aRec = x.record; expect(fromUtf8(x.plaintext)).toBe(`b${round}`);
      const a = send(aRec, `a${round}`); aRec = a.record;
      const y = recv(bob, bRec, a.envelope); bRec = y.record; expect(fromUtf8(y.plaintext)).toBe(`a${round}`);
    }
    // late delivery of old messages from previous chain still works
    r = recv(bob, bRec, msgs[9]); bRec = r.record; expect(fromUtf8(r.plaintext)).toBe('m9');
    r = recv(bob, bRec, msgs[1]); bRec = r.record; expect(fromUtf8(r.plaintext)).toBe('m1');
    // replay is rejected
    expect(() => recv(bob, bRec, msgs[1])).toThrow(CryptoError);
  });

  it('rejects tampered ciphertext without corrupting state', () => {
    const alice = makeDevice();
    const bob = makeDevice();
    let aRec: SessionRecord = { current: initiateSession(alice.identity, bob.bundle()), previous: [] };
    let bRec = emptyRecord();
    const m = send(aRec, 'secret'); aRec = m.record;
    const w = JSON.parse(m.envelope.body);
    const c = fromB64(w.c); c[0] ^= 1; w.c = toB64(c);
    expect(() => recv(bob, bRec, { type: 1, body: JSON.stringify(w) })).toThrow(CryptoError);
    const ok = recv(bob, bRec, m.envelope); bRec = ok.record;
    expect(fromUtf8(ok.plaintext)).toBe('secret');
  });

  it('rejects a bundle with a forged signed prekey', () => {
    const alice = makeDevice();
    const bob = makeDevice();
    const mallory = makeDevice();
    const b = bob.bundle();
    b.signedPreKey = mallory.bundle().signedPreKey;
    expect(() => initiateSession(alice.identity, b)).toThrow(CryptoError);
  });

  it('resolves simultaneous session initiation', () => {
    const alice = makeDevice();
    const bob = makeDevice();
    let aRec: SessionRecord = { current: initiateSession(alice.identity, bob.bundle()), previous: [] };
    let bRec: SessionRecord = { current: initiateSession(bob.identity, alice.bundle()), previous: [] };
    const a1 = send(aRec, 'from alice'); aRec = a1.record;
    const b1 = send(bRec, 'from bob'); bRec = b1.record;
    const rb = recv(bob, bRec, a1.envelope); bRec = rb.record;
    const ra = recv(alice, aRec, b1.envelope); aRec = ra.record;
    expect(fromUtf8(rb.plaintext)).toBe('from alice');
    expect(fromUtf8(ra.plaintext)).toBe('from bob');
    // continue conversation: both now use the most recently established sessions
    for (let i = 0; i < 3; i++) {
      const x = send(aRec, `a${i}`); aRec = x.record;
      const y = recv(bob, bRec, x.envelope); bRec = y.record; expect(fromUtf8(y.plaintext)).toBe(`a${i}`);
      const z = send(bRec, `b${i}`); bRec = z.record;
      const w = recv(alice, aRec, z.envelope); aRec = w.record; expect(fromUtf8(w.plaintext)).toBe(`b${i}`);
    }
  });
});

describe('Sender keys', () => {
  it('encrypts once, decrypts for all members, handles skips', () => {
    const own = createSenderKey();
    const dist = distribution(own);
    let r1 = fromDistribution(JSON.parse(JSON.stringify(dist)));
    let r2 = fromDistribution(dist);
    let s = own;
    const bodies: string[] = [];
    for (let i = 0; i < 5; i++) { const e = groupEncrypt(s, 'g1', utf8(`hi ${i}`)); s = e.state; bodies.push(e.body); }
    for (const b of bodies) { const d = groupDecrypt(r1, 'g1', b); r1 = d.state; }
    let d = groupDecrypt(r2, 'g1', bodies[4]); r2 = d.state; expect(fromUtf8(d.plaintext)).toBe('hi 4');
    d = groupDecrypt(r2, 'g1', bodies[1]); r2 = d.state; expect(fromUtf8(d.plaintext)).toBe('hi 1');
    expect(() => groupDecrypt(r2, 'g1', bodies[1])).toThrow(CryptoError);
    expect(() => groupDecrypt(r1, 'other-group', bodies[0])).toThrow(CryptoError);
  });
  it('rejects forged signatures', () => {
    const own = createSenderKey();
    const r = fromDistribution(distribution(own));
    const attacker = { ...createSenderKey(), keyId: own.keyId, chainKey: own.chainKey };
    const forged = groupEncrypt(attacker, 'g', utf8('evil'));
    expect(() => groupDecrypt(r, 'g', forged.body)).toThrow(CryptoError);
  });
});

describe('extras', () => {
  it('safety numbers match on both sides', () => {
    const a = [generateIdentity().sign.pub, generateIdentity().sign.pub];
    const b = [generateIdentity().sign.pub];
    const s1 = safetyNumber('user-a', a, 'user-b', b);
    const s2 = safetyNumber('user-b', b, 'user-a', [a[1], a[0]]);
    expect(s1.digits).toHaveLength(60);
    expect(s1.digits).toBe(s2.digits);
    const s3 = safetyNumber('user-a', a, 'user-b', [generateIdentity().sign.pub]);
    expect(s3.digits).not.toBe(s1.digits);
  });
  it('sealed box roundtrip', () => {
    const kp = generateDH();
    const sealed = seal(kp.pub, utf8('transfer'));
    expect(fromUtf8(openSealed(kp, sealed))).toBe('transfer');
    expect(() => openSealed(generateDH(), sealed)).toThrow();
  });
  it('file + backup encryption', async () => {
    const data = randomBytes(100_000);
    const enc = await encryptFile(data);
    expect(await decryptFile(enc.data, enc.key, enc.sha256)).toEqual(data);
    await expect(decryptFile(enc.data, toB64(randomBytes(32)))).rejects.toThrow();
    const b = await encryptBackup(utf8('{"chats":[]}'), 'correct horse', 1000);
    expect(fromUtf8(await decryptBackup(b, 'correct horse'))).toBe('{"chats":[]}');
    await expect(decryptBackup(b, 'wrong')).rejects.toThrow();
    expect(generateRecoveryKey()).toMatch(/^\d{64}$/);
  });
});
