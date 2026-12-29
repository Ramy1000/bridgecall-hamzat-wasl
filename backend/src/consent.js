'use strict';

const { getLanguage, detectLanguageFromPhone } = require('./languages');

/**
 * Builds an upfront recording disclosure plan covering every participant's
 * own language. Recording MUST NOT begin until this plan is acknowledged
 * and announced to all participants.
 */
function buildConsentPlan({ sourceLang, targetLang, remotePhone, extraLanguages = [] }) {
  const langs = new Set();

  const resolvedSource = getLanguage(sourceLang)?.code || 'ar';
  langs.add(resolvedSource);

  const detectedRemote = remotePhone ? detectLanguageFromPhone(remotePhone, null) : null;
  if (detectedRemote) {
    langs.add(detectedRemote);
  }

  if (targetLang) {
    const resolvedTarget = getLanguage(targetLang)?.code;
    if (resolvedTarget) langs.add(resolvedTarget);
  }

  for (const code of extraLanguages) {
    const resolved = getLanguage(code)?.code;
    if (resolved) langs.add(resolved);
  }

  const orderedCodes = Array.from(langs);
  const announcements = orderedCodes.map((code) => {
    const lang = getLanguage(code);
    return {
      lang: lang.code,
      name: lang.name,
      englishName: lang.englishName,
      flag: lang.flag,
      bcp47: lang.bcp47,
      twilioLang: lang.twilioLang,
      twilioVoice: lang.twilioVoice,
      dir: lang.dir,
      text: lang.consentText,
    };
  });

  return {
    required: true,
    languages: orderedCodes,
    announcements,
    playBeepAfter: true,
    summary: `Upfront recording notice will be played in: ${announcements.map((a) => a.englishName).join(', ')}.`,
  };
}

/**
 * Validates that recording consent was actually announced in all required
 * participant languages before allowing recording persistence/start.
 */
function validateConsentForRecording(call, incomingConsent) {
  const required = buildConsentPlan({
    sourceLang: call.sourceLang,
    targetLang: call.targetLang,
    remotePhone: call.remotePhone,
  });

  const announced = Array.isArray(incomingConsent?.languages)
    ? incomingConsent.languages.map((c) => String(c).toLowerCase())
    : Array.isArray(call.consentLanguages)
      ? call.consentLanguages
      : [];

  const announcedFlag = Boolean(incomingConsent?.announced ?? call.consentAnnounced);
  if (!announcedFlag) {
    return {
      ok: false,
      error: 'Recording cannot start until the upfront consent notice has been played to all participants.',
      requiredLanguages: required.languages,
    };
  }

  const missing = required.languages.filter((code) => !announced.includes(code));
  if (missing.length > 0) {
    return {
      ok: false,
      error: `Recording consent notice must cover all participant languages. Missing: ${missing.join(', ')}.`,
      requiredLanguages: required.languages,
      missingLanguages: missing,
    };
  }

  return {
    ok: true,
    languages: Array.from(new Set([...required.languages, ...announced])),
    announcedAt: incomingConsent?.announcedAt || call.consentAnnouncedAt || new Date().toISOString(),
  };
}

module.exports = { buildConsentPlan, validateConsentForRecording };
