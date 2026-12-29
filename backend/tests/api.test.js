'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
const { createBridgeServer, exportTranscript } = require('../src/server');
const { detectLanguageFromPhone, listLanguages } = require('../src/languages');
const { buildConsentPlan } = require('../src/consent');
const { buildConsentAndConferenceTwiml, buildCalleeJoinTwiml, verifyTwilioSignature } = require('../src/twilio');
const { normalizeText, offlineTranslate, summarizeTranscript } = require('../src/translator');
const { createSampleWavBuffer } = require('../src/audioStore');

async function startTempServer(opts = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecall-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const audioDir = path.join(tmpDir, 'audio');
  const { server, db, wsHub } = createBridgeServer({
    dbPath,
    audioDir,
    seed: opts.seed !== false,
    apiKey: opts.apiKey || '',
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    port,
    audioDir,
    wsHub,
    async close() {
      wsHub.closeAll();
      await new Promise((resolve) => server.close(resolve));
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function rawHttpGet(port, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('language registry covers 14 languages with E.164 auto-detection', () => {
  const langs = listLanguages();
  assert.equal(langs.length, 14);
  for (const lang of langs) {
    assert.ok(lang.code && lang.name && lang.bcp47 && lang.consentText && lang.twilioVoice);
  }
  assert.equal(detectLanguageFromPhone('+81355501928'), 'ja');
  assert.equal(detectLanguageFromPhone('+201001234567'), 'ar');
  assert.equal(detectLanguageFromPhone('+966501234567'), 'ar');
  assert.equal(detectLanguageFromPhone('+33142685300'), 'fr');
  assert.equal(detectLanguageFromPhone('+14155550100'), 'en');
  assert.equal(detectLanguageFromPhone('+4930123456'), 'de');
  assert.equal(detectLanguageFromPhone('+8221234567'), 'ko');
  assert.equal(detectLanguageFromPhone('+8610123456'), 'zh');
  assert.equal(detectLanguageFromPhone('01001234567', 'ar'), 'ar');
  assert.equal(detectLanguageFromPhone('', 'en'), 'en');
});

test('Arabic normalization & offline multilingual translation across phrasebook', () => {
  assert.equal(normalizeText('أَهْلاً'), 'اهلا');
  assert.equal(normalizeText('مرحباً، كيف حالك؟'), 'مرحبا كيف حالك');
  assert.ok(offlineTranslate('مرحبا كيف حالك', 'ar', 'ja').includes('こんにちは'));
  assert.ok(offlineTranslate('اهلا', 'ar', 'en').includes('Hello'));
  assert.ok(offlineTranslate('شكرا جزيلا على وقتك ومساعدتك', 'ar', 'fr').includes('Merci'));
  assert.ok(offlineTranslate('أحتاج مساعدة طبية أو مستشفى قريب', 'ar', 'ja').includes('病院'));
  assert.equal(offlineTranslate('Hello', 'en', 'en'), 'Hello');
  assert.equal(offlineTranslate('', 'ar', 'en'), '');
});

test('summary skips system consent message when content utterances exist', () => {
  const summary = summarizeTranscript(
    [
      { speaker: 'system', originalLang: 'ar', originalText: 'إشعار تسجيل' },
      { speaker: 'source', originalLang: 'ar', originalText: 'مرحباً', translatedText: 'こんにちは' },
      { speaker: 'target', originalLang: 'ja', originalText: 'ありがとう', translatedText: 'شكراً' },
    ],
    'ar'
  );
  assert.ok(summary.includes('2 رسالة'));
  assert.ok(!summary.includes('إشعار تسجيل'));
});

test('consent plan and Twilio TwiML enforce upfront disclosures and escape XML safely', () => {
  const plan = buildConsentPlan({ sourceLang: 'ar', targetLang: 'ja', remotePhone: '+81355501928' });
  assert.equal(plan.required, true);
  assert.deepEqual(plan.languages, ['ar', 'ja']);

  const twiml = buildConsentAndConferenceTwiml({
    callId: 'call_sec_<script>',
    conferenceName: 'bridge-"test"&1',
    sourceLang: 'ar',
    targetLang: 'ja',
    remotePhone: '+81355501928',
  });
  const arPos = twiml.indexOf('ar-EG');
  const jaPos = twiml.indexOf('ja-JP');
  const recordPos = twiml.indexOf('record="record-from-start"');
  assert.ok(arPos > 0 && jaPos > 0 && arPos < recordPos && jaPos < recordPos);
  assert.ok(!twiml.includes('<script>'), 'XML must be escaped');
  assert.ok(twiml.includes('&lt;script&gt;'));
  assert.ok(twiml.includes('<Stream url='));

  const calleeTwiml = buildCalleeJoinTwiml({
    callId: 'c1',
    conferenceName: 'conf1',
    sourceLang: 'ar',
    targetLang: 'fr',
    remotePhone: '+33142685300',
  });
  assert.ok(calleeTwiml.includes('ar-EG') && calleeTwiml.includes('fr-FR'));

  const url = 'https://example.com/api/twilio/voice';
  const params = { CallSid: 'CA123', From: '+201001234567' };
  const token = 'test-auth-token';
  const sig = crypto.createHmac('sha1', token).update(url + 'CallSidCA123From+201001234567').digest('base64');
  assert.equal(verifyTwilioSignature({ url, params, signature: sig, authToken: token }), true);
  assert.equal(verifyTwilioSignature({ url, params, signature: 'bad-sig', authToken: token }), false);
});

test('security hardening: malformed JSON, path traversal, Range 416, API key auth, settings validation', async () => {
  const srv = await startTempServer({ apiKey: 'secret-token-123' });
  try {
    // Health stays open
    const h = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(h.status, 200);
    assert.equal(h.headers.get('x-content-type-options'), 'nosniff');

    // Protected route rejects missing/wrong API key
    assert.equal((await fetch(`${srv.baseUrl}/api/calls`)).status, 401);
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/calls`, { headers: { 'X-API-Key': 'wrong' } })).status,
      401
    );
    const authHeaders = { 'X-API-Key': 'secret-token-123', 'Content-Type': 'application/json' };
    assert.equal((await fetch(`${srv.baseUrl}/api/calls`, { headers: authHeaders })).status, 200);

    // Malformed JSON -> 400 (not 500)
    const badJson = await fetch(`${srv.baseUrl}/api/translate`, {
      method: 'POST',
      headers: authHeaders,
      body: '{invalid json',
    });
    assert.equal(badJson.status, 400);

    // Non-object JSON -> 400
    const arrJson = await fetch(`${srv.baseUrl}/api/translate`, {
      method: 'POST',
      headers: authHeaders,
      body: '["array"]',
    });
    assert.equal(arrJson.status, 400);

    // Invalid settings rejected -> 400
    const badSettings = await fetch(`${srv.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ defaultSourceLang: 'xx', preferredVoiceSpeed: 9.0 }),
    });
    assert.equal(badSettings.status, 400);

    // Valid settings persist cleanly
    const goodSettings = await fetch(`${srv.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ defaultSourceLang: 'ar', preferredVoiceSpeed: 1.15 }),
    });
    assert.equal(goodSettings.status, 200);
    const saved = await goodSettings.json();
    assert.equal(saved.settings.preferredVoiceSpeed, 1.15);

    // Static path traversal blocked (raw and URL-encoded)
    const trav = await rawHttpGet(srv.port, '/../../etc/passwd');
    assert.equal(trav.status, 403);
    assert.ok(!trav.body.includes('root:'));
    const encTrav = await rawHttpGet(srv.port, '/%2e%2e/%2e%2e/etc/passwd');
    assert.equal(encTrav.status, 403);

    // Missing asset with extension returns 404 (not SPA index.html)
    const missingAsset = await fetch(`${srv.baseUrl}/nonexistent-file.js`);
    assert.equal(missingAsset.status, 404);

    // Invalid Range header on seeded demo audio -> 416
    const badRange = await fetch(`${srv.baseUrl}/api/calls/call_demo_ar_ja/audio`, {
      headers: { 'X-API-Key': 'secret-token-123', Range: 'bytes=9999999-99999999' },
    });
    assert.equal(badRange.status, 416);

    // Upload empty / unsupported audio -> 400
    const emptyAudio = await fetch(`${srv.baseUrl}/api/calls/call_demo_ar_ja/audio`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ audioBase64: '', mimeType: 'audio/wav' }),
    });
    assert.equal(emptyAudio.status, 400);
    const badMime = await fetch(`${srv.baseUrl}/api/calls/call_demo_ar_ja/audio`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ audioBase64: Buffer.from('abc').toString('base64'), mimeType: 'text/html' }),
    });
    assert.equal(badMime.status, 400);
  } finally {
    await srv.close();
  }
});

test('end-to-end flow: consent gate, multi-client WebSocket, binary audio upload, filtering, export, disk cleanup', async () => {
  const srv = await startTempServer();
  try {
    // Create AR <-> JA call (auto-detect Japanese from +81)
    const createRes = await fetch(`${srv.baseUrl}/api/calls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Tokyo Audit Bridge',
        mode: 'call',
        remotePhone: '+81355501928',
        sourceLang: 'ar',
      }),
    });
    assert.equal(createRes.status, 201);
    const { call, consentPlan } = await createRes.json();
    assert.equal(call.targetLang, 'ja');
    assert.deepEqual(consentPlan.languages, ['ar', 'ja']);

    // Starting recording with NO consent -> 400
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/calls/${call.id}/recording/start`, { method: 'POST', body: '{}' })).status,
      400
    );

    // Starting recording with ONLY Japanese consent (missing Arabic) -> 400
    const partialRes = await fetch(`${srv.baseUrl}/api/calls/${call.id}/recording/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ consent: { announced: true, languages: ['ja'] } }),
    });
    assert.equal(partialRes.status, 400);
    assert.deepEqual((await partialRes.json()).missingLanguages, ['ar']);

    // Open TWO simultaneous WebSocket clients and test ping/pong + broadcast
    const events1 = [];
    const events2 = [];
    const ws1 = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/calls/${call.id}`);
    const ws2 = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/calls/${call.id}`);
    await Promise.all([
      new Promise((res, rej) => { ws1.addEventListener('open', res); ws1.addEventListener('error', rej); }),
      new Promise((res, rej) => { ws2.addEventListener('open', res); ws2.addEventListener('error', rej); }),
    ]);
    ws1.addEventListener('message', (e) => events1.push(JSON.parse(String(e.data))));
    ws2.addEventListener('message', (e) => events2.push(JSON.parse(String(e.data))));
    ws1.send(JSON.stringify({ type: 'ping' }));

    // Acknowledge consent in BOTH languages, then start recording
    const ackRes = await fetch(`${srv.baseUrl}/api/calls/${call.id}/consent/acknowledge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ languages: ['ar', 'ja'] }),
    });
    assert.equal(ackRes.status, 200);
    const startRec = await fetch(`${srv.baseUrl}/api/calls/${call.id}/recording/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ consent: { announced: true, languages: ['ar', 'ja'] } }),
    });
    assert.equal(startRec.status, 200);

    // Send Arabic utterance -> translated to Japanese
    const uttRes = await fetch(`${srv.baseUrl}/api/calls/${call.id}/utterance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ speaker: 'source', text: 'شكراً جزيلاً على وقتك ومساعدتك.' }),
    });
    assert.equal(uttRes.status, 201);
    assert.ok((await uttRes.json()).segment.translatedText.includes('ありがとう'));

    // Toggle target translation off -> stays untranslated
    await fetch(`${srv.baseUrl}/api/calls/${call.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetTranslateEnabled: false }),
    });
    const noTrRes = await fetch(`${srv.baseUrl}/api/calls/${call.id}/utterance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ speaker: 'source', text: 'مرحباً' }),
    });
    assert.equal((await noTrRes.json()).segment.translatedText, null);

    // Invalid status update -> 400
    const badStatus = await fetch(`${srv.baseUrl}/api/calls/${call.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'hacked' }),
    });
    assert.equal(badStatus.status, 400);

    await new Promise((r) => setTimeout(r, 120));
    assert.ok(events1.some((e) => e.type === 'pong'));
    assert.ok(events1.some((e) => e.type === 'transcript_segment'));
    assert.ok(events2.some((e) => e.type === 'transcript_segment'));
    ws1.close();
    ws2.close();

    // Upload real WAV binary audio & verify Range 206 streaming
    const wavBuf = createSampleWavBuffer({ durationSeconds: 1.0, toneHz: 440 });
    const upRes = await fetch(`${srv.baseUrl}/api/calls/${call.id}/audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wavBuf,
    });
    assert.equal(upRes.status, 200);
    assert.equal((await upRes.json()).bytes, wavBuf.length);

    const stopRes = await fetch(`${srv.baseUrl}/api/calls/${call.id}/recording/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durationSeconds: 30 }),
    });
    assert.equal(stopRes.status, 200);
    const audioFilePath = path.join(srv.audioDir, `${call.id}.wav`);
    assert.ok(fs.existsSync(audioFilePath));

    const rangeRes = await fetch(`${srv.baseUrl}/api/calls/${call.id}/audio`, {
      headers: { Range: 'bytes=0-43' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(Buffer.from(await rangeRes.arrayBuffer()).subarray(0, 4).toString('ascii'), 'RIFF');

    // Exports (TXT, SRT, JSON)
    assert.ok((await (await fetch(`${srv.baseUrl}/api/calls/${call.id}/export?format=txt`)).text()).includes('Tokyo Audit Bridge'));
    assert.ok((await (await fetch(`${srv.baseUrl}/api/calls/${call.id}/export?format=srt`)).text()).includes('-->'));
    assert.equal((await (await fetch(`${srv.baseUrl}/api/calls/${call.id}/export?format=json`)).json()).id, call.id);

    // Search + mode filter + language filter
    const found = await (await fetch(`${srv.baseUrl}/api/calls?q=${encodeURIComponent('ありがとう')}&mode=call&lang=ja`)).json();
    assert.ok(found.calls.some((c) => c.id === call.id));

    // Delete cleans up DB row AND disk audio file
    assert.equal((await fetch(`${srv.baseUrl}/api/calls/${call.id}`, { method: 'DELETE' })).status, 200);
    assert.equal(fs.existsSync(audioFilePath), false, 'Audio file must be removed on delete');
    assert.equal((await fetch(`${srv.baseUrl}/api/calls/${call.id}`)).status, 404);
  } finally {
    await srv.close();
  }
});

test('exportTranscript helper formats empty transcripts safely', () => {
  const txt = exportTranscript({ id: 'e1', title: 'Empty', mode: 'call', sourceLang: 'ar', targetLang: 'en', consentAnnounced: false, createdAt: '2026-01-01', segments: [] }, 'txt');
  assert.ok(txt.body.includes('Empty'));
  const srt = exportTranscript({ id: 'e1', title: 'Empty', segments: [] }, 'srt');
  assert.equal(srt.ext, 'srt');
});

test('G.711 mu-law codec, RMS energy, and WAV wrapper work accurately', () => {
  const {
    mulawEncodeSample,
    mulawDecodeSample,
    encodePcmToMulawBuffer,
    decodeMulawBuffer,
    pcm16ToWavBuffer,
    computeRmsEnergy,
  } = require('../src/realtimePipeline');

  const testSamples = [-24000, -8000, -1000, 0, 1000, 8000, 24000];
  for (const s of testSamples) {
    const encoded = mulawEncodeSample(s);
    const decoded = mulawDecodeSample(encoded);
    const tolerance = Math.max(256, Math.abs(s) * 0.08);
    assert.ok(Math.abs(decoded - s) <= tolerance, `Expected ${decoded} near ${s}`);
  }

  const pcm = new Int16Array(800);
  for (let i = 0; i < pcm.length; i++) {
    pcm[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / 8000) * 12000);
  }
  const mulaw = encodePcmToMulawBuffer(pcm);
  const roundtrip = decodeMulawBuffer(mulaw);
  assert.equal(roundtrip.length, pcm.length);
  assert.ok(computeRmsEnergy(roundtrip) > 0.15);
  assert.equal(computeRmsEnergy(new Int16Array(160)), 0);

  const wav = pcm16ToWavBuffer(roundtrip, 8000);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 8000);
  assert.equal(wav.length, 44 + roundtrip.length * 2);
});

test('Twilio Media Stream WebSocket drives realtime VAD pipeline and updates /api/pipeline/stats', async () => {
  const { encodePcmToMulawBuffer } = require('../src/realtimePipeline');
  const srv = await startTempServer();
  try {
    const captionEvents = [];
    const captionWs = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/calls/call_stream_qa`);
    await new Promise((res, rej) => { captionWs.addEventListener('open', res); captionWs.addEventListener('error', rej); });
    captionWs.addEventListener('message', (ev) => captionEvents.push(JSON.parse(String(ev.data))));

    const streamWs = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/twilio-stream?callId=call_stream_qa`);
    await new Promise((res, rej) => { streamWs.addEventListener('open', res); streamWs.addEventListener('error', rej); });

    streamWs.send(JSON.stringify({
      event: 'start',
      streamSid: 'MZ_test_stream_1',
      start: {
        streamSid: 'MZ_test_stream_1',
        customParameters: { callId: 'call_stream_qa', sourceLang: 'ar', targetLang: 'ja' },
      },
    }));

    // 8 loud frames (160 samples = 20ms each -> 160ms speech) + 9 silent frames to flush VAD utterance
    const loudPcm = new Int16Array(160).fill(0).map((_, i) => Math.round(Math.sin(i * 0.4) * 14000));
    const loudB64 = encodePcmToMulawBuffer(loudPcm).toString('base64');
    const silentB64 = encodePcmToMulawBuffer(new Int16Array(160)).toString('base64');

    for (let i = 0; i < 8; i++) {
      streamWs.send(JSON.stringify({ event: 'media', streamSid: 'MZ_test_stream_1', media: { track: 'inbound', payload: loudB64 } }));
    }
    for (let i = 0; i < 9; i++) {
      streamWs.send(JSON.stringify({ event: 'media', streamSid: 'MZ_test_stream_1', media: { track: 'inbound', payload: silentB64 } }));
    }

    await new Promise((r) => setTimeout(r, 150));

    const statsRes = await (await fetch(`${srv.baseUrl}/api/pipeline/stats`)).json();
    assert.equal(statsRes.pipeline.packetsReceived, 17);
    assert.ok(statsRes.pipeline.speechFrames >= 8);
    assert.ok(statsRes.pipeline.utterancesDetected >= 1);

    streamWs.send(JSON.stringify({ event: 'stop', streamSid: 'MZ_test_stream_1' }));
    await new Promise((r) => setTimeout(r, 100));

    assert.ok(captionEvents.some((e) => e.type === 'twilio_stream_started'));
    assert.ok(captionEvents.some((e) => e.type === 'vad_state' && e.speaking === true));
    assert.ok(captionEvents.some((e) => e.type === 'vad_utterance'));
    assert.ok(captionEvents.some((e) => e.type === 'twilio_stream_stopped'));

    captionWs.close();
    streamWs.close();
  } finally {
    await srv.close();
  }
});

test('AI/heuristic summarizer extracts action items and /api/calls/:id/summarize updates DB', async () => {
  const { extractHeuristicSummary } = require('../src/summarizer');
  const heuristic = extractHeuristicSummary([
    { speaker: 'source', originalLang: 'ar', originalText: 'لنتفق على موعد الاجتماع وسأرسل لك التفاصيل والسعر النهائي.' },
    { speaker: 'target', originalLang: 'ja', originalText: 'はい、会議の時間を決めましょう。' },
  ], 'ar');
  assert.ok(heuristic.actionItems.length >= 2);
  assert.ok(heuristic.keyTopics.includes('meeting'));
  assert.ok(heuristic.keyTopics.includes('pricing'));

  const srv = await startTempServer();
  try {
    const sumRes = await fetch(`${srv.baseUrl}/api/calls/call_demo_ar_ja/summarize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outputLang: 'en' }),
    });
    assert.equal(sumRes.status, 200);
    const data = await sumRes.json();
    assert.ok(data.summary.includes('Session summary'));
    assert.ok(Array.isArray(data.actionItems) && data.actionItems.length >= 1);

    const fetched = await (await fetch(`${srv.baseUrl}/api/calls/call_demo_ar_ja`)).json();
    assert.equal(fetched.call.summary, data.summary);
    assert.deepEqual(fetched.call.actionItems, data.actionItems);
  } finally {
    await srv.close();
  }
});

test('contacts CRUD auto-detects language from phone and persists cleanly', async () => {
  const srv = await startTempServer();
  try {
    const list0 = await (await fetch(`${srv.baseUrl}/api/contacts`)).json();
    assert.ok(list0.contacts.length >= 3, 'Expected seeded international contacts');

    // Validation rejects missing fields
    assert.equal((await fetch(`${srv.baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'No Phone' }),
    })).status, 400);

    // Create contact without preferredLang -> auto-detect German from +49
    const createRes = await fetch(`${srv.baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Lukas Weber', phone: '+49301234567', notes: 'Berlin partner' }),
    });
    assert.equal(createRes.status, 201);
    const { contact } = await createRes.json();
    assert.equal(contact.preferredLang, 'de');

    // Patch contact
    const patchRes = await fetch(`${srv.baseUrl}/api/contacts/${contact.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preferredLang: 'fr', notes: 'Updated note' }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).contact.preferredLang, 'fr');

    // Search
    const search = await (await fetch(`${srv.baseUrl}/api/contacts?q=Lukas`)).json();
    assert.ok(search.contacts.some((c) => c.id === contact.id));

    // Delete
    assert.equal((await fetch(`${srv.baseUrl}/api/contacts/${contact.id}`, { method: 'DELETE' })).status, 200);
    assert.equal((await fetch(`${srv.baseUrl}/api/contacts/${contact.id}`)).status, 404);
  } finally {
    await srv.close();
  }
});

test('stats, TTS fallback, Twilio speak TwiML, transcribe route, and vCard/CSV contacts export', async () => {
  const srv = await startTempServer();
  try {
    // Aggregate stats
    const statsRes = await (await fetch(`${srv.baseUrl}/api/stats`)).json();
    assert.equal(statsRes.stats.totalCalls, 3);
    assert.equal(statsRes.stats.phoneCalls, 2);
    assert.equal(statsRes.stats.faceToFace, 1);
    assert.equal(statsRes.stats.consentVerified, 3);
    assert.equal(statsRes.stats.totalContacts, 3);
    assert.ok(statsRes.stats.totalDurationSeconds > 300);
    assert.ok(Array.isArray(statsRes.stats.topLanguagePairs) && statsRes.stats.topLanguagePairs.length > 0);

    // TTS validation & offline client directive
    assert.equal((await fetch(`${srv.baseUrl}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })).status, 400);

    const ttsRes = await (await fetch(`${srv.baseUrl}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'مرحباً بك', lang: 'ar' }),
    })).json();
    assert.equal(ttsRes.fallback, 'client-tts');
    assert.equal(ttsRes.bcp47, 'ar-EG');
    assert.equal(ttsRes.twilioVoice, 'Polly.Zeina');

    // Twilio /speak TwiML with XML escaping
    const speakRes = await fetch(`${srv.baseUrl}/api/twilio/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ text: 'Hello <world> & friends', lang: 'ja' }).toString(),
    });
    assert.equal(speakRes.status, 200);
    const speakXml = await speakRes.text();
    assert.ok(speakXml.includes('ja-JP'));
    assert.ok(speakXml.includes('&lt;world&gt; &amp; friends'));
    assert.ok(!speakXml.includes('<world>'));

    // Transcribe route returns clear status when no cloud STT key configured
    const trRes = await fetch(`${srv.baseUrl}/api/calls/call_demo_ar_ja/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang: 'ar', targetLang: 'ja' }),
    });
    assert.equal(trRes.status, 200);
    const trData = await trRes.json();
    assert.equal(trData.transcribed, false);
    assert.ok(trData.reason.includes('DEEPGRAM_API_KEY'));

    // vCard export (.vcf)
    const vcfRes = await fetch(`${srv.baseUrl}/api/contacts/export?format=vcf`);
    assert.equal(vcfRes.status, 200);
    assert.ok(vcfRes.headers.get('content-type').includes('text/vcard'));
    const vcfBody = await vcfRes.text();
    assert.ok(vcfBody.includes('BEGIN:VCARD') && vcfBody.includes('Kenji Tanaka') && vcfBody.includes('+81355501928'));

    // Formula-safe CSV export (add contact with leading '=' to verify neutralization)
    await fetch(`${srv.baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '=HYPERLINK("bad")', phone: '+201000000000', notes: 'safe check' }),
    });
    const csvRes = await fetch(`${srv.baseUrl}/api/contacts/export?format=csv`);
    assert.equal(csvRes.status, 200);
    const csvBody = await csvRes.text();
    assert.ok(csvBody.includes(`"'=HYPERLINK(""bad"")"`), 'CSV formula injection must be neutralized');
  } finally {
    await srv.close();
  }
});

test('rooms.js unit checks: room code, scrypt PIN hashing, SAS fingerprint, ephemeral wipe', () => {
  const {
    generateRoomCode,
    normalizeRoomCode,
    hashPin,
    verifyPin,
    computeSafetyFingerprint,
    createRoomManager,
  } = require('../src/rooms');

  const code = generateRoomCode(6);
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(normalizeRoomCode(' ab-12 cd '), 'AB12CD');

  const pinHash = hashPin('4829');
  assert.ok(pinHash && !pinHash.includes('4829'), 'PIN must never be stored in plaintext');
  assert.equal(verifyPin('4829', pinHash), true);
  assert.equal(verifyPin('0000', pinHash), false);
  assert.equal(verifyPin('', pinHash), false);
  assert.equal(verifyPin('', null), true);

  const sas1 = computeSafetyFingerprint('AB12CD', '2026-12-29T00:00:00Z', 'secret-salt');
  const sas2 = computeSafetyFingerprint('AB12CD', '2026-12-29T00:00:00Z', 'secret-salt');
  assert.deepEqual(sas1, sas2);
  assert.match(sas1.code, /^\d{4}$/);
  assert.ok(sas1.label.includes(' · '));

  const rm = createRoomManager({ ttlMs: 60_000 });
  const room = rm.createRoom({ title: 'Zero Retention Test', mode: 'audio', pin: '7777', ephemeral: true, creatorLang: 'ar' });
  assert.equal(room.pinRequired, true);
  assert.equal('pinHash' in room, false, 'Serialized room must never expose pinHash');
  assert.equal(room.ephemeral, true);
  assert.equal(room.mode, 'audio');

  assert.equal(rm.joinRoom({ code: room.code, peerId: 'h1', displayName: 'Host', lang: 'ar', pin: 'wrong' }).status, 403);
  assert.equal(rm.joinRoom({ code: room.code, peerId: 'h1', displayName: 'Host', lang: 'ar', pin: '7777' }).ok, true);
  assert.equal(rm.requestRecordingConsent(room.code, 'h1').ok, false, 'Recording must be blocked in ephemeral mode');

  const left = rm.leaveRoom(room.code, 'h1');
  assert.equal(left.deleted, true, 'Ephemeral room must be wiped immediately when empty');
  assert.equal(rm.getRoom(room.code), null);
});

test('rateLimit.js enforces per-key window and reports retryAfterSec', () => {
  const { createRateLimiter } = require('../src/rateLimit');
  const rl = createRateLimiter({ windowMs: 10_000, maxRequests: 3 });
  assert.equal(rl.check('ip:1').allowed, true);
  assert.equal(rl.check('ip:1').allowed, true);
  const third = rl.check('ip:1');
  assert.equal(third.allowed, true);
  assert.equal(third.remaining, 0);
  const fourth = rl.check('ip:1');
  assert.equal(fourth.allowed, false);
  assert.ok(fourth.retryAfterSec >= 1 && fourth.retryAfterSec <= 10);
  assert.equal(rl.check('ip:2').allowed, true, 'Separate keys must have independent buckets');
});

test('REST /api/rooms security headers, PIN lockout (429), and delete cleanup', async () => {
  const srv = await startTempServer();
  try {
    const health = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).version, '2.0.0');
    assert.equal(health.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.ok((health.headers.get('permissions-policy') || '').includes('microphone=(self)'));

    const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'PIN Locked Room', mode: 'video', pin: '2468', ephemeral: false, creatorLang: 'ar' }),
    });
    assert.equal(createRes.status, 201);
    const { room, invitePath } = await createRes.json();
    assert.equal(room.pinRequired, true);
    assert.equal('pinHash' in room, false);
    assert.equal(invitePath, `/?room=${room.code}`);

    const meta = await (await fetch(`${srv.baseUrl}/api/rooms/${room.code}`)).json();
    assert.equal('pinHash' in meta.room, false);
    assert.equal(meta.room.pinRequired, true);

    const stats = await (await fetch(`${srv.baseUrl}/api/rooms/stats`)).json();
    assert.equal(stats.rooms.activeRooms, 1);

    // Exhaust 10 allowed bad PIN attempts -> 11th must return 429
    for (let i = 0; i < 10; i++) {
      const bad = await fetch(`${srv.baseUrl}/api/rooms/${room.code}/verify-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '0000' }),
      });
      assert.equal(bad.status, 403, `Attempt ${i + 1} should return 403`);
    }
    const locked = await fetch(`${srv.baseUrl}/api/rooms/${room.code}/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '2468' }),
    });
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.headers.get('retry-after')) >= 1);

    const del = await fetch(`${srv.baseUrl}/api/rooms/${room.code}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.equal((await fetch(`${srv.baseUrl}/api/rooms/${room.code}`)).status, 404);
  } finally {
    await srv.close();
  }
});

test('WebSocket /ws/rooms/:code two-peer E2E: auth, signaling relay, mutual consent handshake, live caption, SOS, ephemeral wipe', async () => {
  const srv = await startTempServer();
  try {
    const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Two Peer E2E', mode: 'video', pin: '9135', ephemeral: true, creatorLang: 'ar' }),
    });
    assert.equal(createRes.status, 201);
    const { room } = await createRes.json();

    const hostEvents = [];
    const guestEvents = [];
    const hostWs = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/rooms/${room.code}`);
    const guestWs = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/rooms/${room.code}`);
    await Promise.all([
      new Promise((res, rej) => { hostWs.addEventListener('open', res); hostWs.addEventListener('error', rej); }),
      new Promise((res, rej) => { guestWs.addEventListener('open', res); guestWs.addEventListener('error', rej); }),
    ]);
    hostWs.addEventListener('message', (ev) => hostEvents.push(JSON.parse(String(ev.data))));
    guestWs.addEventListener('message', (ev) => guestEvents.push(JSON.parse(String(ev.data))));

    const waitFor = async (arr, predicate, label, timeoutMs = 4000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const hit = arr.find(predicate);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`Timed out waiting for ${label}. Got: ${JSON.stringify(arr.map((x) => x.type))}`);
    };

    // 1. Signaling before join -> 401
    hostWs.send(JSON.stringify({ type: 'offer', payload: { sdp: 'fake' } }));
    const err401 = await waitFor(hostEvents, (e) => e.type === 'room_error' && e.status === 401, '401 unjoined');
    assert.equal(err401.status, 401);

    // 2. Wrong PIN on join -> 403
    hostWs.send(JSON.stringify({ type: 'join', peerId: 'host_1', displayName: 'أحمد', lang: 'ar', pin: 'wrong' }));
    await waitFor(hostEvents, (e) => e.type === 'room_error' && e.status === 403, '403 wrong PIN');

    // 3. Valid host (ar) + guest (en) join
    hostWs.send(JSON.stringify({ type: 'join', peerId: 'host_1', displayName: 'أحمد', lang: 'ar', pin: '9135' }));
    await waitFor(hostEvents, (e) => e.type === 'joined', 'host joined');

    guestWs.send(JSON.stringify({ type: 'join', peerId: 'guest_1', displayName: 'Sarah', lang: 'en', pin: '9135' }));
    await waitFor(guestEvents, (e) => e.type === 'joined', 'guest joined');
    await waitFor(hostEvents, (e) => e.type === 'peer_joined' && e.peerId === 'guest_1', 'host sees guest');

    // 4. Offer / Answer / ICE relay
    hostWs.send(JSON.stringify({ type: 'offer', to: 'guest_1', payload: { type: 'offer', sdp: 'v=0-offer' } }));
    const offerMsg = await waitFor(guestEvents, (e) => e.type === 'offer', 'guest offer');
    assert.equal(offerMsg.payload.sdp, 'v=0-offer');

    guestWs.send(JSON.stringify({ type: 'answer', to: 'host_1', payload: { type: 'answer', sdp: 'v=0-answer' } }));
    const ansMsg = await waitFor(hostEvents, (e) => e.type === 'answer', 'host answer');
    assert.equal(ansMsg.payload.sdp, 'v=0-answer');

    hostWs.send(JSON.stringify({ type: 'ice', to: 'guest_1', payload: { candidate: 'cand:1' } }));
    const iceMsg = await waitFor(guestEvents, (e) => e.type === 'ice', 'guest ice');
    assert.equal(iceMsg.payload.candidate, 'cand:1');

    // 5. Consent request blocked while ephemeral mode is ON
    hostWs.send(JSON.stringify({ type: 'consent_request' }));
    await waitFor(hostEvents, (e) => e.type === 'room_error' && e.status === 400, 'consent blocked in ephemeral');

    // 6. Toggle ephemeral OFF -> request consent -> deny cancels -> retry & approve starts recording
    hostWs.send(JSON.stringify({ type: 'ephemeral_toggle', ephemeral: false }));
    await waitFor(guestEvents, (e) => e.type === 'ephemeral_updated' && e.ephemeral === false, 'ephemeral off');

    hostWs.send(JSON.stringify({ type: 'consent_request' }));
    const req1 = await waitFor(guestEvents, (e) => e.type === 'consent_requested', 'consent requested 1');
    assert.equal(req1.room.recordingState, 'pending_consent');
    assert.ok(req1.consentTexts.ar && req1.consentTexts.en);

    guestWs.send(JSON.stringify({ type: 'consent_response', approved: false }));
    const denied = await waitFor(hostEvents, (e) => e.type === 'consent_updated' && e.rejected === true, 'consent rejected');
    assert.equal(denied.room.recordingState, 'idle');

    hostWs.send(JSON.stringify({ type: 'consent_request' }));
    guestEvents.length = 0;
    await waitFor(guestEvents, (e) => e.type === 'consent_requested', 'consent requested 2');

    guestWs.send(JSON.stringify({ type: 'consent_response', approved: true }));
    const approved = await waitFor(hostEvents, (e) => e.type === 'consent_updated' && e.started === true, 'consent started');
    assert.equal(approved.room.recordingState, 'recording');

    // 7. Live caption & SOS alert translated ar -> en
    hostWs.send(JSON.stringify({ type: 'live_caption', lang: 'ar', text: 'مرحبا كيف حالك' }));
    const cap = await waitFor(guestEvents, (e) => e.type === 'live_caption', 'live caption');
    assert.ok(cap.translations.en && cap.translations.en.length > 0, 'Expected English translation');

    hostWs.send(JSON.stringify({ type: 'sos_alert', lang: 'ar', text: 'أحتاج مساعدة طبية أو مستشفى قريب' }));
    const sos = await waitFor(guestEvents, (e) => e.type === 'sos_alert', 'sos alert');
    assert.ok(sos.translations.en && sos.translations.en.length > 0, 'Expected translated SOS alert');

    // 8. Toggle ephemeral back ON (resets recordingState) and disconnect both -> room wiped!
    hostWs.send(JSON.stringify({ type: 'ephemeral_toggle', ephemeral: true }));
    const ephOn = await waitFor(guestEvents, (e) => e.type === 'ephemeral_updated' && e.ephemeral === true, 'ephemeral back on');
    assert.equal(ephOn.room.recordingState, 'idle');

    hostWs.close();
    guestWs.close();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal((await fetch(`${srv.baseUrl}/api/rooms/${room.code}`)).status, 404, 'Ephemeral room must wipe after disconnect');
  } finally {
    await srv.close();
  }
});

test('auth.js & fileStore.js unit checks: E.164 normalization, Arabic digits, OTP hashing, file allowlist & SHA-256', () => {
  const { normalizePhone, sanitizeHandle, hashSecret, verifySecret, maskPhone } = require('../src/auth');
  const { createFileStore } = require('../src/fileStore');

  assert.equal(normalizePhone('01001234567'), '+201001234567');
  assert.equal(normalizePhone('٠١٠١٢٣٤٥٦٧٨'), '+201012345678');
  assert.equal(normalizePhone('+81 3-5550-1928'), '+81355501928');
  assert.equal(normalizePhone('0033142685300'), '+33142685300');
  assert.equal(normalizePhone('123'), null);
  assert.equal(sanitizeHandle('@Ahmed_Dev!'), 'ahmed_dev');
  assert.equal(sanitizeHandle('ab'), null);
  assert.ok(maskPhone('+201001234567').includes('••••'));

  const otpHash = hashSecret('654321');
  assert.ok(!otpHash.includes('654321'));
  assert.equal(verifySecret('654321', otpHash), true);
  assert.equal(verifySecret('000000', otpHash), false);

  const tmpFiles = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-files-'));
  try {
    const store = createFileStore(tmpFiles);
    const saved = store.saveBuffer({ buffer: Buffer.from('hello world'), originalName: 'notes.txt', mimeType: 'text/plain' });
    assert.equal(saved.category, 'text');
    assert.equal(saved.previewSafe, true);
    assert.equal(saved.sha256.length, 64);
    assert.throws(() => store.saveBuffer({ buffer: Buffer.from('<script>'), originalName: 'evil.html', mimeType: 'text/html' }));
    assert.throws(() => store.saveBuffer({ buffer: Buffer.from('MZ'), originalName: 'virus.exe', mimeType: 'application/octet-stream' }));
  } finally {
    fs.rmSync(tmpFiles, { recursive: true, force: true });
  }
});

test('Messenger v2.0 E2E: phone OTP login, privacy search, WS chat, translated text/voice, original file preview/Range/SHA-256, reactions, decisions, chat lock, and incoming call ringing', async () => {
  const srv = await startTempServer();
  try {
    // 1. Unauthenticated access blocked
    assert.equal((await fetch(`${srv.baseUrl}/api/conversations`)).status, 401);

    // 2. Sign in as seeded Ahmed (+201001112222) and Kenji (+81355501928)
    const otp1 = await (await fetch(`${srv.baseUrl}/api/auth/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '01001112222' }),
    })).json();
    assert.equal(otp1.phone, '+201001112222');
    assert.equal(otp1.deliveryMode, 'demo-local');
    assert.match(otp1.devOtpCode, /^\d{6}$/);

    // Wrong OTP -> 401
    assert.equal((await fetch(`${srv.baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: otp1.phone, code: '000000' }),
    })).status, 401);

    const authAhmed = await (await fetch(`${srv.baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: otp1.phone, code: otp1.devOtpCode }),
    })).json();
    assert.equal(authAhmed.user.preferredLang, 'ar');

    const otp2 = await (await fetch(`${srv.baseUrl}/api/auth/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '+81355501928' }),
    })).json();
    const authKenji = await (await fetch(`${srv.baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: otp2.phone, code: otp2.devOtpCode }),
    })).json();
    assert.equal(authKenji.user.preferredLang, 'ja');

    const ahmedHdr = { Authorization: `Bearer ${authAhmed.token}`, 'Content-Type': 'application/json' };
    const kenjiHdr = { Authorization: `Bearer ${authKenji.token}`, 'Content-Type': 'application/json' };

    // 3. Connect both users via authenticated /ws/chat (reject bad token with 401!)
    const ahmedEvents = [];
    const kenjiEvents = [];
    const wsAhmed = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/chat?token=${authAhmed.token}`);
    const wsKenji = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/chat?token=${authKenji.token}`);
    await Promise.all([
      new Promise((res, rej) => { wsAhmed.addEventListener('open', res); wsAhmed.addEventListener('error', rej); }),
      new Promise((res, rej) => { wsKenji.addEventListener('open', res); wsKenji.addEventListener('error', rej); }),
    ]);
    wsAhmed.addEventListener('message', (ev) => ahmedEvents.push(JSON.parse(String(ev.data))));
    wsKenji.addEventListener('message', (ev) => kenjiEvents.push(JSON.parse(String(ev.data))));

    const waitFor = async (arr, pred, label, ms = 4000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        const hit = arr.find(pred);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(arr.map((x) => x.type))}`);
    };

    // 4. Privacy toggle hides phone in partial search while @handle still works
    await fetch(`${srv.baseUrl}/api/users/me`, { method: 'PATCH', headers: kenjiHdr, body: JSON.stringify({ phoneVisible: false }) });
    const byHandle = await (await fetch(`${srv.baseUrl}/api/users/search?q=@kenji`, { headers: ahmedHdr })).json();
    assert.ok(byHandle.users.length >= 1 && byHandle.users[0].phoneHidden === true);
    assert.ok(byHandle.users[0].phone.includes('••••'));
    await fetch(`${srv.baseUrl}/api/users/me`, { method: 'PATCH', headers: kenjiHdr, body: JSON.stringify({ phoneVisible: true }) });

    // 5. Open seeded conversation & send translated message with priority + No-Forward lock
    const convs = await (await fetch(`${srv.baseUrl}/api/conversations`, { headers: ahmedHdr })).json();
    assert.ok(convs.conversations.length >= 1);
    const convId = convs.conversations[0].id;

    const sendRes = await fetch(`${srv.baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: ahmedHdr,
      body: JSON.stringify({ text: 'مرحبا كيف حالك', origLang: 'ar', targetLang: 'ja', priority: 'urgent', noForward: true }),
    });
    assert.equal(sendRes.status, 201);
    const sent = await sendRes.json();
    assert.equal(sent.message.priority, 'urgent');
    assert.equal(sent.message.noForward, true);
    assert.ok(sent.message.translations.ja && sent.message.translations.ja.length > 0);

    await waitFor(kenjiEvents, (e) => e.type === 'chat_message' && e.message.id === sent.message.id, 'kenji receives chat');

    // Typing indicator + read receipts
    wsAhmed.send(JSON.stringify({ type: 'typing', conversationId: convId, typing: true }));
    await waitFor(kenjiEvents, (e) => e.type === 'typing' && e.typing === true, 'kenji sees typing');
    await fetch(`${srv.baseUrl}/api/conversations/${convId}/read`, { method: 'POST', headers: kenjiHdr });
    await waitFor(ahmedEvents, (e) => e.type === 'messages_read', 'ahmed sees read receipt');

    // Reactions, edit, pin decision, delete
    const reactRes = await (await fetch(`${srv.baseUrl}/api/messages/${sent.message.id}/react`, {
      method: 'POST', headers: kenjiHdr, body: JSON.stringify({ emoji: '👍' }),
    })).json();
    assert.equal(reactRes.message.reactions[0].count, 1);

    await fetch(`${srv.baseUrl}/api/messages/${sent.message.id}/pin`, { method: 'POST', headers: ahmedHdr });
    const decisions = await (await fetch(`${srv.baseUrl}/api/conversations/${convId}/decisions`, { headers: ahmedHdr })).json();
    assert.ok(decisions.decisions.some((d) => d.id === sent.message.id));

    const edited = await (await fetch(`${srv.baseUrl}/api/messages/${sent.message.id}`, {
      method: 'PATCH', headers: ahmedHdr, body: JSON.stringify({ bodyText: 'شكرا جزيلا', origLang: 'ar', targetLang: 'ja' }),
    })).json();
    assert.equal(edited.message.bodyText, 'شكرا جزيلا');

    const extracted = await (await fetch(`${srv.baseUrl}/api/conversations/${convId}/extract-decisions`, {
      method: 'POST', headers: ahmedHdr,
    })).json();
    assert.ok(Array.isArray(extracted.actionItems));

    // 6. Upload original-quality file + verify SHA-256 + Range 206 + sandbox CSP header
    const sampleContent = Buffer.from('Original contract text — zero compression!', 'utf8');
    const upFile = await fetch(`${srv.baseUrl}/api/conversations/${convId}/files`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authAhmed.token}`,
        'Content-Type': 'text/plain',
        'X-File-Name': encodeURIComponent('contract.txt'),
        'X-Message-Kind': 'file',
        'X-Caption': encodeURIComponent('أحتاج مساعدة طبية أو مستشفى قريب'),
        'X-Orig-Lang': 'ar',
      },
      body: sampleContent,
    });
    assert.equal(upFile.status, 201);
    const upData = await upFile.json();
    assert.equal(upData.attachment.sizeBytes, sampleContent.length);
    assert.equal(upData.attachment.sha256.length, 64);
    assert.ok(upData.message.translations.ja);

    const previewRes = await fetch(`${srv.baseUrl}${upData.attachment.previewUrl}&token=${authKenji.token}`);
    assert.equal(previewRes.status, 200);
    assert.ok((previewRes.headers.get('content-security-policy') || '').includes('sandbox'));
    assert.equal(previewRes.headers.get('x-bridgecall-sha256'), upData.attachment.sha256);

    const rangeRes = await fetch(`${srv.baseUrl}${upData.attachment.downloadUrl}?token=${authKenji.token}`, {
      headers: { Range: 'bytes=0-7' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(await rangeRes.text(), 'Original');

    // Upload voice note (WAV) with caption translated ar -> ja
    const wavBuf = createSampleWavBuffer({ durationSeconds: 0.5, toneHz: 440 });
    const voiceUp = await fetch(`${srv.baseUrl}/api/conversations/${convId}/files`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authAhmed.token}`,
        'Content-Type': 'audio/wav',
        'X-File-Name': 'voice-test.wav',
        'X-Message-Kind': 'voice',
        'X-Caption': encodeURIComponent('مرحبا كيف حالك'),
        'X-Duration-Sec': '2.4',
        'X-Orig-Lang': 'ar',
      },
      body: wavBuf,
    });
    assert.equal(voiceUp.status, 201);
    const voiceData = await voiceUp.json();
    assert.equal(voiceData.message.kind, 'voice');
    assert.equal(voiceData.message.voiceDurationSec, 2.4);

    // 7. Chat Lock PIN & TTL settings
    const lockRes = await (await fetch(`${srv.baseUrl}/api/conversations/${convId}/settings`, {
      method: 'PATCH', headers: ahmedHdr, body: JSON.stringify({ ttlHours: 24, pin: '4321' }),
    })).json();
    assert.equal(lockRes.conversation.locked, true);
    assert.equal(lockRes.conversation.ttlHours, 24);
    assert.equal((await fetch(`${srv.baseUrl}/api/conversations/${convId}/verify-pin`, {
      method: 'POST', headers: ahmedHdr, body: JSON.stringify({ pin: '0000' }),
    })).status, 403);
    assert.equal((await fetch(`${srv.baseUrl}/api/conversations/${convId}/verify-pin`, {
      method: 'POST', headers: ahmedHdr, body: JSON.stringify({ pin: '4321' }),
    })).status, 200);

    // 8. 1-Click WebRTC call from inside chat rings Kenji live!
    const callRes = await (await fetch(`${srv.baseUrl}/api/conversations/${convId}/call`, {
      method: 'POST', headers: ahmedHdr, body: JSON.stringify({ mode: 'video', ephemeral: true }),
    })).json();
    assert.match(callRes.room.code, /^[A-HJ-NP-Z2-9]{6}$/);
    const ring = await waitFor(kenjiEvents, (e) => e.type === 'incoming_call', 'kenji incoming call');
    assert.equal(ring.roomCode, callRes.room.code);
    assert.equal(ring.mode, 'video');

    // Delete message for everyone
    const delMsg = await (await fetch(`${srv.baseUrl}/api/messages/${sent.message.id}`, {
      method: 'DELETE', headers: ahmedHdr,
    })).json();
    assert.equal(delMsg.message.deletedForAll, true);
    assert.equal(delMsg.message.bodyText, '');

    wsAhmed.close();
    wsKenji.close();
  } finally {
    await srv.close();
  }
});

test('GET /api/gifs serves animated stickers (Arabic & English search) and messenger accepts kind=gif', async () => {
  const srv = await startTempServer();
  try {
    const allRes = await fetch(`${srv.baseUrl}/api/gifs`);
    assert.equal(allRes.status, 200);
    const all = await allRes.json();
    assert.ok(all.items.length >= 20);
    assert.ok(all.items[0].url.startsWith('data:image/svg+xml'));

    const arSearch = await (await fetch(`${srv.baseUrl}/api/gifs?q=${encodeURIComponent('ضحك')}`)).json();
    assert.ok(arSearch.items.some((g) => g.id === 'stk_laugh'));

    // Sign in as Ahmed & send GIF message into seeded conversation
    const otp = await (await fetch(`${srv.baseUrl}/api/auth/request-otp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '+201001112222' }),
    })).json();
    const auth = await (await fetch(`${srv.baseUrl}/api/auth/verify-otp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: otp.phone, code: otp.devOtpCode }),
    })).json();
    const hdr = { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' };
    const convs = await (await fetch(`${srv.baseUrl}/api/conversations`, { headers: hdr })).json();
    const convId = convs.conversations[0].id;

    // Reject javascript: URL
    assert.equal((await fetch(`${srv.baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST', headers: hdr, body: JSON.stringify({ kind: 'gif', gifUrl: 'javascript:alert(1)' }),
    })).status, 400);

    // Accept safe animated sticker
    const gifMsg = await fetch(`${srv.baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST', headers: hdr, body: JSON.stringify({ kind: 'gif', gifUrl: arSearch.items[0].url, gifTitle: arSearch.items[0].title }),
    });
    assert.equal(gifMsg.status, 201);
    const gifData = await gifMsg.json();
    assert.equal(gifData.message.kind, 'gif');
    assert.ok(gifData.message.translations._gifUrl.startsWith('data:image/svg+xml'));
  } finally {
    await srv.close();
  }
});



