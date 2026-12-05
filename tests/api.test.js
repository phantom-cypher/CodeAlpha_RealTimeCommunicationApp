const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { webcrypto } = require('node:crypto');
const { createApp } = require('../src/app');
const { createSocketServer } = require('../src/socket');

async function startTestServer() {
  const { app, db } = createApp({ dbPath: ':memory:' });
  const server = http.createServer(app);
  const io = createSocketServer(server, db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, io, db, baseUrl: `http://127.0.0.1:${port}` };
}

function extractCookie(res) {
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const raw = setCookie.find((c) => c.startsWith('rtc_token='));
  return raw ? raw.split(';')[0] : '';
}

test('auth, rooms, and AES-256-GCM encrypted file upload/download round-trip', async () => {
  const { server, io, db, baseUrl } = await startTestServer();
  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ava@pulsemeet.app', password: 'password123' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = extractCookie(loginRes);
    assert.ok(cookie.startsWith('rtc_token='));

    // Create a new room
    const roomRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Security Review' }),
    });
    assert.equal(roomRes.status, 201);
    const { room } = await roomRes.json();
    assert.equal(room.code, 'security-review');

    // Derive AES-256-GCM key and encrypt file bytes using Web Crypto
    const enc = new TextEncoder();
    const baseKey = await webcrypto.subtle.importKey(
      'raw',
      enc.encode('shared-secret-pass'),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    const aesKey = await webcrypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: enc.encode(`pulsemeet-e2ee-${room.code}`),
        iterations: 100000,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );

    const plaintext = 'Confidential architecture notes for PulseMeet';
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const encryptedBuf = await webcrypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      enc.encode(plaintext)
    );
    const ivB64 = Buffer.from(iv).toString('base64');
    const ctB64 = Buffer.from(encryptedBuf).toString('base64');

    const uploadRes = await fetch(`${baseUrl}/api/rooms/${room.code}/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        fileName: 'notes.txt',
        mimeType: 'text/plain',
        sizeBytes: Buffer.byteLength(plaintext),
        iv: ivB64,
        ciphertext: ctB64,
      }),
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()).file;

    // Fetch encrypted file back and verify server stored ciphertext (not plaintext)
    const fetchFileRes = await fetch(`${baseUrl}/api/rooms/files/${uploaded.id}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(fetchFileRes.status, 200);
    const stored = (await fetchFileRes.json()).file;
    assert.notEqual(stored.ciphertext, plaintext);

    const decryptedBuf = await webcrypto.subtle.decrypt(
      { name: 'AES-GCM', iv: Buffer.from(stored.iv, 'base64') },
      aesKey,
      Buffer.from(stored.ciphertext, 'base64')
    );
    assert.equal(new TextDecoder().decode(decryptedBuf), plaintext);
  } finally {
    io.close();
    await new Promise((r) => server.close(r));
    db.close();
  }
});

test('Socket.IO enforces JWT cookie auth and handles room:join signaling', async () => {
  const { server, io, db, baseUrl } = await startTestServer();
  try {
    // 1. Unauthenticated Socket.IO polling handshake -> connect then auth error
    const unauthOpen = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling`);
    const unauthText = await unauthOpen.text();
    const unauthSid = JSON.parse(unauthText.slice(1)).sid;
    await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${unauthSid}`, {
      method: 'POST',
      body: '40',
    });
    const unauthPoll = await fetch(
      `${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${unauthSid}`
    );
    const unauthPollBody = await unauthPoll.text();
    assert.ok(unauthPollBody.includes('Authentication required'));

    // 2. Authenticated user joins room via Socket.IO
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'liam@pulsemeet.app', password: 'password123' }),
    });
    const cookie = extractCookie(loginRes);

    const openRes = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling`, {
      headers: { Cookie: cookie },
    });
    const openText = await openRes.text();
    const sid = JSON.parse(openText.slice(1)).sid;

    // Connect Socket.IO namespace
    await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${sid}`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: '40',
    });
    await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${sid}`, {
      headers: { Cookie: cookie },
    });

    // Emit room:join
    await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${sid}`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: '42' + JSON.stringify(['room:join', { roomCode: 'design-sync', videoOn: true, audioOn: true }]),
    });

    const statePoll = await fetch(
      `${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${sid}`,
      { headers: { Cookie: cookie } }
    );
    const stateBody = await statePoll.text();
    assert.ok(stateBody.includes('room:state'));
    assert.ok(stateBody.includes('design-sync'));
  } finally {
    io.close();
    await new Promise((r) => server.close(r));
    db.close();
  }
});

test('static frontend HTML and Socket.IO client script load cleanly', async () => {
  const { server, io, db, baseUrl } = await startTestServer();
  try {
    for (const path of ['/', '/auth.html', '/socket.io/socket.io.js']) {
      const res = await fetch(`${baseUrl}${path}`);
      assert.equal(res.status, 200, `Expected 200 for ${path}`);
    }
  } finally {
    io.close();
    await new Promise((r) => server.close(r));
    db.close();
  }
});
