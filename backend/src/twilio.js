'use strict';

const crypto = require('node:crypto');
const { config } = require('./config');
const { buildConsentPlan } = require('./consent');

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generates Twilio TwiML that ALWAYS plays the upfront recording consent
 * disclosure in EVERY participant's language BEFORE joining/recording
 * the conference or starting a Media Stream.
 */
function buildConsentAndConferenceTwiml({
  callId,
  conferenceName,
  sourceLang = 'ar',
  targetLang = 'en',
  remotePhone = '',
  enableStream = true,
  streamWsUrl = '',
}) {
  const plan = buildConsentPlan({ sourceLang, targetLang, remotePhone });
  const sayBlocks = plan.announcements
    .map(
      (a) =>
        `  <Say voice="${escapeXml(a.twilioVoice)}" language="${escapeXml(a.twilioLang)}">${escapeXml(a.text)}</Say>`
    )
    .join('\n  <Pause length="1"/>\n');

  const recordingCallback = `${config.publicBaseUrl}/api/twilio/recording-status?callId=${encodeURIComponent(callId)}`;
  const wsTarget = streamWsUrl || `${config.publicBaseUrl.replace(/^http/i, 'ws')}/ws/twilio-stream?callId=${encodeURIComponent(callId)}`;

  const streamBlock = enableStream
    ? `  <Start>\n    <Stream url="${escapeXml(wsTarget)}" track="both_tracks">\n      <Parameter name="callId" value="${escapeXml(callId)}"/>\n      <Parameter name="sourceLang" value="${escapeXml(sourceLang)}"/>\n      <Parameter name="targetLang" value="${escapeXml(targetLang)}"/>\n    </Stream>\n  </Start>\n`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
${sayBlocks}
${streamBlock}  <Dial>
    <Conference
      beep="true"
      record="record-from-start"
      recordingStatusCallback="${escapeXml(recordingCallback)}"
      recordingStatusCallbackEvent="completed"
      startConferenceOnEnter="true"
      endConferenceOnExit="false"
    >${escapeXml(conferenceName || `bridgecall-${callId}`)}</Conference>
  </Dial>
</Response>`;
}

/**
 * Generates Twilio TwiML for outbound call legs where the callee hears the
 * recording disclosure clearly in their own language before bridging.
 */
function buildCalleeJoinTwiml({ callId, conferenceName, targetLang = 'en', sourceLang = 'ar', remotePhone = '' }) {
  const plan = buildConsentPlan({ sourceLang, targetLang, remotePhone });
  const sayBlocks = plan.announcements
    .map(
      (a) =>
        `  <Say voice="${escapeXml(a.twilioVoice)}" language="${escapeXml(a.twilioLang)}">${escapeXml(a.text)}</Say>`
    )
    .join('\n  <Pause length="1"/>\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
${sayBlocks}
  <Dial>
    <Conference beep="true" startConferenceOnEnter="true" endConferenceOnExit="false">${escapeXml(conferenceName || `bridgecall-${callId}`)}</Conference>
  </Dial>
</Response>`;
}

/**
 * Verifies Twilio's X-Twilio-Signature header using HMAC-SHA1.
 */
function verifyTwilioSignature({ url, params = {}, signature, authToken }) {
  if (!authToken || !signature) return false;
  const sortedKeys = Object.keys(params).sort();
  let data = url;
  for (const key of sortedKeys) {
    data += key + params[key];
  }
  const expected = crypto
    .createHmac('sha1', authToken)
    .update(Buffer.from(data, 'utf8'))
    .digest('base64');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Places an outbound call via Twilio REST API when credentials are configured.
 */
async function placeTwilioCall({ to, callId, sourceLang, targetLang }) {
  const { accountSid, authToken, phoneNumber } = config.twilio;
  if (!accountSid || !authToken || !phoneNumber) {
    throw new Error('Twilio credentials are not configured.');
  }

  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Calls.json`;
  const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  const callbackUrl = `${config.publicBaseUrl}/api/twilio/voice?callId=${encodeURIComponent(callId)}&sourceLang=${encodeURIComponent(sourceLang)}&targetLang=${encodeURIComponent(targetLang)}&remotePhone=${encodeURIComponent(to)}`;

  const body = new URLSearchParams({
    To: to,
    From: phoneNumber,
    Url: callbackUrl,
  });

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.message || `Twilio API error: HTTP ${res.status}`);
  }
  return data;
}

module.exports = {
  escapeXml,
  buildConsentAndConferenceTwiml,
  buildCalleeJoinTwiml,
  verifyTwilioSignature,
  placeTwilioCall,
};
