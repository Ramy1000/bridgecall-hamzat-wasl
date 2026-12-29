'use strict';

const state = {
  languages: [],
  phrases: [],
  langMap: new Map(),
  f2fSegments: [],
  phraseCategory: 'all',
  libraryMode: '',
  activeCall: null,
  activeSegments: [],
  ws: null,
  callTimerId: null,
  callElapsedSec: 0,
  selectedCallId: null,
  autoSpeak: true,
  speechRate: 1.0,
  activeRecognition: null,
  pendingDeleteId: null,
  contacts: [],
  mediaRecorder: null,
  mediaChunks: [],
  mediaStream: null,
};

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove('show'), 2800);
}
window.showToast = showToast;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getLang(code) {
  return state.langMap.get(code) || state.languages[0] || { code, name: code, flag: '🌐', bcp47: code, dir: 'ltr', consentText: '' };
}

function speakText(text, langCode) {
  if (!('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const lang = getLang(langCode);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang.bcp47 || langCode;
    u.rate = state.speechRate;
    window.speechSynthesis.speak(u);
  } catch {
    // Ignore browser speech synthesis restriction
  }
}

function speakSequence(items) {
  if (!('speechSynthesis' in window) || !items.length) return;
  try {
    window.speechSynthesis.cancel();
    items.forEach((item) => {
      const u = new SpeechSynthesisUtterance(item.text);
      u.lang = item.bcp47 || item.lang;
      u.rate = state.speechRate;
      window.speechSynthesis.speak(u);
    });
  } catch {
    // Ignore
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('تم نسخ النص إلى الحافظة.');
  } catch {
    showToast('تعذر النسخ التلقائي.');
  }
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function populateLanguageSelect(selectEl, selectedCode) {
  selectEl.innerHTML = state.languages
    .map((l) => `<option value="${l.code}" ${l.code === selectedCode ? 'selected' : ''}>${l.flag} ${l.name} (${l.englishName})</option>`)
    .join('');
}

function formatDuration(sec) {
  const total = Math.max(0, Number(sec || 0));
  const m = String(Math.floor(total / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function renderBubble(seg) {
  const orig = getLang(seg.originalLang);
  const tgt = seg.translatedLang ? getLang(seg.translatedLang) : null;
  const roleLabel =
    seg.speaker === 'system'
      ? 'إشعار التسجيل'
      : seg.speaker === 'source'
        ? 'أنت'
        : 'الطرف الآخر';
  const ts = seg.timestampMs !== undefined ? formatDuration(Math.floor(seg.timestampMs / 1000)) : '';
  const copyVal = seg.translatedText || seg.originalText;

  return `
    <div class="bubble ${escapeHtml(seg.speaker)}">
      <div class="bubble-meta">
        <span><strong>${roleLabel}</strong> · ${orig.flag} ${escapeHtml(orig.name)} ${ts ? `<span class="bubble-time">· ${ts}</span>` : ''}</span>
        <span class="bubble-meta-actions">
          <button class="mini-btn" type="button" data-copy="${escapeHtml(copyVal)}" title="نسخ">نسخ</button>
          <button class="mini-btn" type="button" data-speak="${escapeHtml(copyVal)}" data-lang="${escapeHtml(seg.translatedLang || seg.originalLang)}" title="استماع">استماع</button>
        </span>
      </div>
      <p class="bubble-orig" dir="${orig.dir || 'auto'}">${escapeHtml(seg.originalText)}</p>
      ${seg.translatedText ? `<p class="bubble-trans" dir="${tgt?.dir || 'auto'}">${tgt?.flag || ''} ${escapeHtml(seg.translatedText)}</p>` : ''}
    </div>
  `;
}

function bindBubbleActions(container) {
  container.querySelectorAll('[data-speak]').forEach((btn) => {
    btn.addEventListener('click', () => speakText(btn.dataset.speak, btn.dataset.lang));
  });
  container.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => copyText(btn.dataset.copy));
  });
}

// ---- Theme Toggle ----
function initTheme() {
  const saved = localStorage.getItem('bridgecall.theme') || 'auto';
  applyTheme(saved);
  $('themeToggleBtn').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    const isDark = current === 'dark' || (current === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const next = isDark ? 'light' : 'dark';
    localStorage.setItem('bridgecall.theme', next);
    applyTheme(next);
  });
}

function applyTheme(mode) {
  document.documentElement.setAttribute('data-theme', mode);
  const isDark = mode === 'dark' || (mode === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  $('themeIconMoon').classList.toggle('hidden', isDark);
  $('themeIconSun').classList.toggle('hidden', !isDark);
}

// ---- Tabs ----
function initTabs() {
  document.querySelectorAll('.nav-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      document.querySelectorAll('.nav-tab').forEach((t) => {
        t.classList.toggle('active', t === tab);
        t.setAttribute('aria-selected', t === tab ? 'true' : 'false');
      });
      document.querySelectorAll('.panel').forEach((p) => {
        p.classList.toggle('active', p.id === `panel-${target}`);
      });
      if (target === 'library') loadLibrary();
    });
  });
}

// ---- Face-to-Face Bridge ----
function renderF2FFeed() {
  const feed = $('f2fFeed');
  if (state.f2fSegments.length === 0) {
    feed.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
          </svg>
        </div>
        <p class="empty-title">BridgeCall جاهز للترجمة الفورية</p>
        <p class="empty-desc">اختر أي لغتين، ثم اكتب أو تحدث أو اضغط على إحدى العبارات السريعة بالأسفل.</p>
      </div>
    `;
    return;
  }
  feed.innerHTML = state.f2fSegments.map(renderBubble).join('');
  bindBubbleActions(feed);
  feed.scrollTop = feed.scrollHeight;
}

function renderQuickPhrases() {
  const src = $('f2fSourceLang').value || 'ar';
  const cat = state.phraseCategory;
  const list = cat === 'all' ? state.phrases : state.phrases.filter((p) => p.category === cat);
  const box = $('quickPhrases');
  box.innerHTML = list
    .map((p) => `<button class="chip" type="button" data-phrase="${escapeHtml(p[src] || p.en)}">${escapeHtml(p[src] || p.en)}</button>`)
    .join('');
  box.querySelectorAll('[data-phrase]').forEach((btn) => {
    btn.addEventListener('click', () => translateF2F('source', btn.dataset.phrase));
  });
}

function renderCallQuickChips() {
  if (!state.activeCall) return;
  const speaker = $('utteranceSpeaker').value || 'source';
  const lang = speaker === 'source' ? state.activeCall.sourceLang : state.activeCall.targetLang;
  const box = $('callQuickChips');
  box.innerHTML = state.phrases
    .slice(0, 5)
    .map((p) => `<button class="chip" type="button" data-call-phrase="${escapeHtml(p[lang] || p.en)}">${escapeHtml(p[lang] || p.en)}</button>`)
    .join('');
  box.querySelectorAll('[data-call-phrase]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('utteranceInput').value = btn.dataset.callPhrase;
      sendUtterance();
    });
  });
}

async function translateF2F(speaker, rawText) {
  const text = String(rawText || '').trim();
  if (!text) return;
  const sourceLang = speaker === 'source' ? $('f2fSourceLang').value : $('f2fTargetLang').value;
  const targetLang = speaker === 'source' ? $('f2fTargetLang').value : $('f2fSourceLang').value;

  try {
    const res = await api('/api/translate', {
      method: 'POST',
      body: JSON.stringify({ text, sourceLang, targetLang }),
    });
    state.f2fSegments.push({
      speaker,
      originalLang: sourceLang,
      originalText: text,
      translatedLang: targetLang,
      translatedText: res.translatedText,
      timestampMs: state.f2fSegments.length * 5000,
    });
    renderF2FFeed();
    if (state.autoSpeak) speakText(res.translatedText, targetLang);
  } catch (err) {
    showToast(`خطأ في الترجمة: ${err.message}`);
  }
}

function startSpeechInput(langCode, inputEl, buttonEl, onDone) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    showToast('متصفحك لا يدعم التعرف المباشر على الصوت — يمكنك الكتابة مباشرة.');
    return;
  }
  if (state.activeRecognition) {
    state.activeRecognition.stop();
    state.activeRecognition = null;
    return;
  }
  const rec = new SR();
  rec.lang = getLang(langCode).bcp47;
  rec.interimResults = false;
  state.activeRecognition = rec;
  buttonEl.classList.add('recording');
  $('f2fWaveform').classList.remove('hidden');
  showToast('جاري الاستماع...');

  rec.onresult = (e) => {
    const transcript = e.results?.[0]?.[0]?.transcript || '';
    inputEl.value = transcript;
    if (transcript) onDone(transcript);
  };
  rec.onerror = () => showToast('لم يتم التقاط الصوت بوضوح، حاول مرة أخرى.');
  rec.onend = () => {
    buttonEl.classList.remove('recording');
    $('f2fWaveform').classList.add('hidden');
    state.activeRecognition = null;
  };
  rec.start();
}

async function saveF2FSession() {
  if (state.f2fSegments.length === 0) {
    showToast('ابدأ محادثة أولاً قبل حفظ الجلسة.');
    return;
  }
  const sourceLang = $('f2fSourceLang').value;
  const targetLang = $('f2fTargetLang').value;
  try {
    const { call } = await api('/api/calls', {
      method: 'POST',
      body: JSON.stringify({
        title: `لقاء مباشر (${getLang(sourceLang).englishName} ⇄ ${getLang(targetLang).englishName})`,
        mode: 'face_to_face',
        sourceLang,
        targetLang,
      }),
    });
    await api(`/api/calls/${call.id}/consent/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ languages: [sourceLang, targetLang] }),
    });
    for (const seg of state.f2fSegments) {
      await api(`/api/calls/${call.id}/utterance`, {
        method: 'POST',
        body: JSON.stringify({
          speaker: seg.speaker,
          text: seg.originalText,
          originalLang: seg.originalLang,
          targetLang: seg.translatedLang,
          timestampMs: seg.timestampMs,
        }),
      });
    }
    await api(`/api/calls/${call.id}/recording/stop`, {
      method: 'POST',
      body: JSON.stringify({ durationSeconds: Math.max(10, state.f2fSegments.length * 6) }),
    });
    showToast('تم حفظ الجلسة في مكتبة التسجيلات مع توثيق الإشعار.');
  } catch (err) {
    showToast(`تعذر الحفظ: ${err.message}`);
  }
}

// ---- Live Call Translator & Recorder ----
async function refreshConsentPreview() {
  const sourceLang = $('callSourceLang').value || 'ar';
  const targetLang = $('callTargetLang').value || 'ja';
  const remotePhone = $('callPhoneInput').value.trim();
  try {
    const plan = await api('/api/consent/plan', {
      method: 'POST',
      body: JSON.stringify({ sourceLang, targetLang, remotePhone }),
    });
    const list = $('consentPreviewList');
    list.innerHTML = plan.announcements
      .map(
        (a) => `
        <div class="consent-item">
          <div dir="${a.dir}"><strong>${a.flag} ${escapeHtml(a.name)}:</strong> ${escapeHtml(a.text)}</div>
          <button class="mini-btn" type="button" data-speak="${escapeHtml(a.text)}" data-lang="${a.lang}">استماع</button>
        </div>`
      )
      .join('');
    bindBubbleActions(list);
    state._consentPlan = plan;
  } catch {
    // ignore preview errors
  }
}

function startCallTimer() {
  stopCallTimer();
  state.callElapsedSec = 0;
  $('callTimer').textContent = '00:00';
  state.callTimerId = setInterval(() => {
    state.callElapsedSec += 1;
    $('callTimer').textContent = formatDuration(state.callElapsedSec);
  }, 1000);
}

function stopCallTimer() {
  if (state.callTimerId) {
    clearInterval(state.callTimerId);
    state.callTimerId = null;
  }
}

function connectCallWebSocket(callId) {
  if (state.ws) {
    state.ws.close();
    state.ws = null;
  }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws/calls/${callId}`);
  ws.onopen = () => { $('wsStatusPill').textContent = 'بث مباشر متصل'; };
  ws.onclose = () => { $('wsStatusPill').textContent = 'غير متصل'; };
  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'transcript_segment' && msg.segment) {
        if (!state.activeSegments.some((s) => s.id === msg.segment.id)) {
          state.activeSegments.push(msg.segment);
          renderLiveCaptions();
        }
      }
      if ((msg.type === 'consent_announced' || msg.type === 'recording_started' || msg.type === 'call_updated') && msg.call) {
        state.activeCall = msg.call;
        if (msg.segment && !state.activeSegments.some((s) => s.id === msg.segment.id)) {
          state.activeSegments.push(msg.segment);
        }
        renderActiveCallUI();
      }
    } catch {
      // ignore invalid frames
    }
  };
  state.ws = ws;
}

function renderActiveCallUI() {
  const call = state.activeCall;
  if (!call) {
    $('callSetupView').classList.remove('hidden');
    $('activeCallView').classList.add('hidden');
    stopCallTimer();
    return;
  }
  $('callSetupView').classList.add('hidden');
  $('activeCallView').classList.remove('hidden');

  const src = getLang(call.sourceLang);
  const tgt = getLang(call.targetLang);
  $('activeCallTitle').textContent = call.title;
  $('activeCallPair').textContent = `${src.flag} ${src.name} ⇄ ${tgt.flag} ${tgt.name}${call.remotePhone ? ` · ${call.remotePhone}` : ''}`;

  $('activeConsentBadge').classList.toggle('hidden', !call.consentAnnounced);
  $('activeRecBadge').classList.toggle('hidden', !call.isRecording);
  $('callWaveform').classList.toggle('hidden', !call.isRecording);

  const srcBtn = $('toggleSourceTranslateBtn');
  srcBtn.setAttribute('aria-pressed', call.sourceTranslateEnabled ? 'true' : 'false');
  srcBtn.querySelector('.switch-pill').textContent = call.sourceTranslateEnabled ? 'مفعّلة' : 'متوقفة';
  srcBtn.querySelector('.switch-pill').className = `switch-pill ${call.sourceTranslateEnabled ? 'on' : 'off'}`;

  const tgtBtn = $('toggleTargetTranslateBtn');
  tgtBtn.setAttribute('aria-pressed', call.targetTranslateEnabled ? 'true' : 'false');
  tgtBtn.querySelector('.switch-pill').textContent = call.targetTranslateEnabled ? 'مفعّلة' : 'متوقفة';
  tgtBtn.querySelector('.switch-pill').className = `switch-pill ${call.targetTranslateEnabled ? 'on' : 'off'}`;

  $('announceAndRecordBtn').classList.toggle('hidden', call.isRecording);
  renderCallQuickChips();
  renderLiveCaptions();
}

function renderLiveCaptions() {
  const feed = $('liveCaptionsFeed');
  if (state.activeSegments.length === 0) {
    feed.innerHTML = `<div class="empty-state"><p class="empty-desc">ابدأ بإذاعة إشعار التسجيل للطرفين أو أرسل أول جملة للترجمة المباشرة.</p></div>`;
    return;
  }
  feed.innerHTML = state.activeSegments.map(renderBubble).join('');
  bindBubbleActions(feed);
  feed.scrollTop = feed.scrollHeight;
}

async function startLiveCall() {
  try {
    const title = $('callTitleInput').value.trim();
    const remotePhone = $('callPhoneInput').value.trim();
    const sourceLang = $('callSourceLang').value;
    const targetLang = $('callTargetLang').value;
    const { call, consentPlan } = await api('/api/calls', {
      method: 'POST',
      body: JSON.stringify({ title, mode: 'call', remotePhone, sourceLang, targetLang }),
    });
    state.activeCall = call;
    state.activeSegments = [];
    state._consentPlan = consentPlan;
    startCallTimer();
    connectCallWebSocket(call.id);
    renderActiveCallUI();
    showToast('تم إنشاء المكالمة المترجمة. أذع الإشعار لبدء التسجيل.');
  } catch (err) {
    showToast(err.message);
  }
}

async function startMicCapture() {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.mediaStream = stream;
    state.mediaChunks = [];
    const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm'
      : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';
    const recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) state.mediaChunks.push(ev.data);
    };
    recorder.start(500);
    state.mediaRecorder = recorder;
  } catch {
    // Graceful fallback: server generates demo WAV when mic permission is unavailable
    state.mediaRecorder = null;
    state.mediaStream = null;
    state.mediaChunks = [];
  }
}

async function stopMicCaptureAndUpload(callId) {
  const recorder = state.mediaRecorder;
  if (!recorder) return false;
  return new Promise((resolve) => {
    const finalize = async () => {
      try {
        if (state.mediaStream) {
          state.mediaStream.getTracks().forEach((t) => t.stop());
          state.mediaStream = null;
        }
        const mimeType = (recorder.mimeType || 'audio/webm').split(';')[0];
        const blob = new Blob(state.mediaChunks, { type: mimeType });
        state.mediaRecorder = null;
        state.mediaChunks = [];
        if (blob.size < 256) return resolve(false);
        const res = await fetch(`/api/calls/${callId}/audio`, {
          method: 'POST',
          headers: { 'Content-Type': mimeType },
          body: blob,
        });
        resolve(res.ok);
      } catch {
        resolve(false);
      }
    };
    if (recorder.state === 'inactive') {
      finalize();
    } else {
      recorder.onstop = finalize;
      recorder.stop();
    }
  });
}

async function announceAndStartRecording() {
  if (!state.activeCall) return;
  const plan = state._consentPlan;
  const langs = plan?.languages || [state.activeCall.sourceLang, state.activeCall.targetLang];
  try {
    if (plan?.announcements?.length) {
      speakSequence(plan.announcements);
    }
    const ack = await api(`/api/calls/${state.activeCall.id}/consent/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ languages: langs }),
    });
    if (ack.segment && !state.activeSegments.some((s) => s.id === ack.segment.id)) {
      state.activeSegments.push(ack.segment);
    }
    const started = await api(`/api/calls/${state.activeCall.id}/recording/start`, {
      method: 'POST',
      body: JSON.stringify({ consent: { announced: true, languages: langs } }),
    });
    state.activeCall = started.call;
    await startMicCapture();
    renderActiveCallUI();
    showToast(state.mediaRecorder ? 'تم إعلام الطرفين وبدأ تسجيل الميكروفون.' : 'تم إعلام الطرفين وبدأ التسجيل.');
  } catch (err) {
    showToast(err.message);
  }
}

async function endLiveCall() {
  if (!state.activeCall) return;
  const callId = state.activeCall.id;
  try {
    await stopMicCaptureAndUpload(callId);
    await api(`/api/calls/${callId}/recording/stop`, {
      method: 'POST',
      body: JSON.stringify({ durationSeconds: Math.max(8, state.callElapsedSec || state.activeSegments.length * 7) }),
    });
    if (state.ws) {
      state.ws.close();
      state.ws = null;
    }
    state.activeCall = null;
    state.activeSegments = [];
    renderActiveCallUI();
    showToast('تم إنهاء المكالمة وحفظها في مكتبة التسجيلات.');
    state.selectedCallId = callId;
    await loadLibrary();
  } catch (err) {
    showToast(err.message);
  }
}

async function sendUtterance() {
  if (!state.activeCall) return;
  const text = $('utteranceInput').value.trim();
  if (!text) return;
  const speaker = $('utteranceSpeaker').value;
  $('utteranceInput').value = '';
  try {
    const res = await api(`/api/calls/${state.activeCall.id}/utterance`, {
      method: 'POST',
      body: JSON.stringify({ speaker, text }),
    });
    if (!state.activeSegments.some((s) => s.id === res.segment.id)) {
      state.activeSegments.push(res.segment);
      renderLiveCaptions();
    }
    if (state.autoSpeak && res.segment.translatedText) {
      speakText(res.segment.translatedText, res.segment.translatedLang);
    }
  } catch (err) {
    showToast(err.message);
  }
}

async function toggleCallTranslate(side) {
  if (!state.activeCall) return;
  const patch = side === 'source'
    ? { sourceTranslateEnabled: !state.activeCall.sourceTranslateEnabled }
    : { targetTranslateEnabled: !state.activeCall.targetTranslateEnabled };
  try {
    const res = await api(`/api/calls/${state.activeCall.id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    state.activeCall = res.call;
    renderActiveCallUI();
  } catch (err) {
    showToast(err.message);
  }
}

// ---- Library ----
async function loadLibrary() {
  loadLibraryStats();
  const q = $('librarySearch').value.trim();
  const mode = state.libraryMode;
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (mode) params.set('mode', mode);
  try {
    const { calls } = await api(`/api/calls?${params.toString()}`);
    const list = $('callsList');
    if (calls.length === 0) {
      list.innerHTML = `<div class="empty-state"><p class="empty-desc">لا توجد نتائج مطابقة.</p></div>`;
      return;
    }
    list.innerHTML = calls
      .map((c) => {
        const src = getLang(c.sourceLang);
        const tgt = getLang(c.targetLang);
        const modeLabel = c.mode === 'face_to_face' ? 'لقاء مباشر' : 'مكالمة';
        return `
          <button class="call-row ${c.id === state.selectedCallId ? 'selected' : ''}" type="button" data-call-id="${c.id}">
            <p class="call-row-title">${escapeHtml(c.title)}</p>
            <div class="call-row-meta">
              <span>${src.flag} ⇄ ${tgt.flag}</span>
              <span>·</span>
              <span>${modeLabel}</span>
              <span>·</span>
              <span>${formatDuration(c.durationSeconds)}</span>
              ${c.segmentCount ? `<span>· ${c.segmentCount} رسالة</span>` : ''}
              ${c.consentAnnounced ? '<span style="color:var(--green);font-weight:700">✓ إشعار موثق</span>' : ''}
            </div>
          </button>`;
      })
      .join('');
    list.querySelectorAll('[data-call-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedCallId = btn.dataset.callId;
        list.querySelectorAll('.call-row').forEach((r) => r.classList.toggle('selected', r === btn));
        loadCallDetail(btn.dataset.callId);
      });
    });
    if (state.selectedCallId && calls.some((c) => c.id === state.selectedCallId)) {
      loadCallDetail(state.selectedCallId);
    } else if (!state.selectedCallId && calls[0]) {
      state.selectedCallId = calls[0].id;
      loadCallDetail(calls[0].id);
    }
  } catch (err) {
    showToast(err.message);
  }
}

async function loadLibraryStats() {
  const strip = $('libraryStatsStrip');
  if (!strip) return;
  try {
    const { stats } = await api('/api/stats');
    const mins = Math.max(0, Math.round((stats.totalDurationSeconds || 0) / 60));
    const cards = [
      [stats.totalCalls, 'إجمالي الجلسات'],
      [stats.phoneCalls, 'مكالمات مسجلة'],
      [stats.faceToFace, 'لقاءات مباشرة'],
      [stats.totalContacts, 'جهات الاتصال'],
      [`${mins} د`, 'إجمالي المدة'],
      [stats.consentVerified, 'إشعارات موثّقة'],
    ];
    strip.innerHTML = cards
      .map(([v, label]) => `<div class="stat-card"><span class="stat-value">${escapeHtml(v)}</span><span class="stat-label">${escapeHtml(label)}</span></div>`)
      .join('');
  } catch {
    // ignore transient stats failure
  }
}

async function loadCallDetail(id) {
  try {
    const { call } = await api(`/api/calls/${id}`);
    const pane = $('callDetailPane');
    const src = getLang(call.sourceLang);
    const tgt = getLang(call.targetLang);
    const consentNames = (call.consentLanguages || []).map((c) => getLang(c).name).join('، ');
    const actionItems = Array.isArray(call.actionItems) ? call.actionItems : [];

    pane.innerHTML = `
      <h2 class="section-title">${escapeHtml(call.title)}</h2>
      <p class="section-desc">${src.flag} ${escapeHtml(src.name)} ⇄ ${tgt.flag} ${escapeHtml(tgt.name)} · المدة ${formatDuration(call.durationSeconds)}${call.consentAnnounced ? ` · <span style="color:var(--green);font-weight:700">إشعار موثق بـ: ${escapeHtml(consentNames)}</span>` : ''}</p>
      ${call.audioUrl ? `<audio controls preload="none" src="${escapeHtml(call.audioUrl)}"></audio>` : ''}
      ${call.summary ? `<div class="summary-box"><strong>ملخص الجلسة:</strong> ${escapeHtml(call.summary)}</div>` : ''}
      <div class="action-items-box">
        <div class="action-items-head">
          <strong style="font-size:0.86rem">المهام والنقاط المستخلصة (${actionItems.length})</strong>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${call.audioUrl ? `<button class="mini-btn" type="button" id="transcribeAudioBtn">تفريغ الصوت</button>` : ''}
            <button class="mini-btn" type="button" id="regenSummaryBtn">تحديث الملخص والمهام</button>
          </div>
        </div>
        ${actionItems.length
          ? `<ul class="action-items-list">${actionItems.map((it) => `<li>${escapeHtml(it)}</li>`).join('')}</ul>`
          : `<p class="section-desc" style="font-size:0.82rem">اضغط «تحديث الملخص والمهام» لتحليل نص الجلسة.</p>`}
      </div>
      <div class="detail-actions">
        <a class="btn btn-soft btn-sm" href="/api/calls/${call.id}/export?format=txt" download>تصدير TXT</a>
        <a class="btn btn-soft btn-sm" href="/api/calls/${call.id}/export?format=srt" download>تصدير SRT</a>
        <a class="btn btn-soft btn-sm" href="/api/calls/${call.id}/export?format=json" download>تصدير JSON</a>
        <button class="btn btn-danger btn-sm" type="button" id="deleteCallBtn">حذف نهائي</button>
      </div>
      <div class="conversation-feed" style="max-height:380px">
        ${(call.segments || []).map(renderBubble).join('')}
      </div>
    `;
    bindBubbleActions(pane);
    $('deleteCallBtn').addEventListener('click', () => openDeleteModal(call));
    const trBtn = $('transcribeAudioBtn');
    if (trBtn) {
      trBtn.addEventListener('click', async () => {
        try {
          const out = await api(`/api/calls/${call.id}/transcribe`, {
            method: 'POST',
            body: JSON.stringify({ lang: call.sourceLang, targetLang: call.targetLang }),
          });
          showToast(out.transcribed ? 'تم تفريغ الصوت وترجمته بنجاح.' : (out.reason || 'أضف مفتاح Deepgram أو OpenAI لتفعيل التفريغ السحابي.'));
          if (out.transcribed) loadCallDetail(call.id);
        } catch (err) {
          showToast(err.message);
        }
      });
    }
    $('regenSummaryBtn').addEventListener('click', async () => {
      try {
        await api(`/api/calls/${call.id}/summarize`, {
          method: 'POST',
          body: JSON.stringify({ outputLang: call.sourceLang }),
        });
        showToast('تم تحديث الملخص واستخراج المهام.');
        loadCallDetail(call.id);
      } catch (err) {
        showToast(err.message);
      }
    });
  } catch (err) {
    showToast(err.message);
  }
}

async function loadContacts() {
  try {
    const { contacts } = await api('/api/contacts');
    state.contacts = contacts || [];
    const box = $('contactsChips');
    if (!box) return;
    if (state.contacts.length === 0) {
      box.innerHTML = `<span class="section-desc" style="font-size:0.8rem">لا توجد جهات اتصال محفوظة بعد.</span>`;
      return;
    }
    box.innerHTML = state.contacts
      .map((c) => {
        const l = getLang(c.preferredLang);
        return `
          <span class="contact-chip" data-contact-id="${escapeHtml(c.id)}">
            <span class="contact-pick" data-pick="${escapeHtml(c.id)}">${l.flag} ${escapeHtml(c.name)} <small style="color:var(--ink-muted)" dir="ltr">${escapeHtml(c.phone)}</small></span>
            <button class="contact-del" type="button" data-del-contact="${escapeHtml(c.id)}" title="حذف">×</button>
          </span>`;
      })
      .join('');
    box.querySelectorAll('[data-pick]').forEach((el) => {
      el.addEventListener('click', () => {
        const c = state.contacts.find((x) => x.id === el.dataset.pick);
        if (!c) return;
        $('callTitleInput').value = `مكالمة مع ${c.name}`;
        $('callPhoneInput').value = c.phone;
        $('callTargetLang').value = c.preferredLang;
        const lang = getLang(c.preferredLang);
        $('detectedLangBadge').textContent = `تم الاختيار: ${lang.flag} ${lang.name}`;
        $('detectedLangBadge').classList.remove('hidden');
        refreshConsentPreview();
      });
    });
    box.querySelectorAll('[data-del-contact]').forEach((btn) => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        try {
          await api(`/api/contacts/${btn.dataset.delContact}`, { method: 'DELETE' });
          loadContacts();
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  } catch {
    // ignore
  }
}

async function handleImportAudio(file) {
  if (!file) return;
  const sourceLang = $('callSourceLang').value || 'ar';
  const targetLang = $('callTargetLang').value || 'en';
  const mime = (file.type || 'audio/wav').split(';')[0];
  try {
    const { call } = await api('/api/calls', {
      method: 'POST',
      body: JSON.stringify({
        title: `تسجيل مستورد — ${file.name.replace(/\.[^.]+$/, '')}`,
        mode: 'imported',
        sourceLang,
        targetLang,
      }),
    });
    await api(`/api/calls/${call.id}/consent/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ languages: [sourceLang, targetLang] }),
    });
    const uploadRes = await fetch(`/api/calls/${call.id}/audio`, {
      method: 'POST',
      headers: { 'Content-Type': mime },
      body: file,
    });
    if (!uploadRes.ok) {
      const errData = await uploadRes.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${uploadRes.status}`);
    }
    await api(`/api/calls/${call.id}/recording/stop`, {
      method: 'POST',
      body: JSON.stringify({ durationSeconds: 10 }),
    });
    state.selectedCallId = call.id;
    showToast('تم استيراد الملف الصوتي وحفظه في المكتبة.');
    loadLibrary();
  } catch (err) {
    showToast(`تعذر الاستيراد: ${err.message}`);
  }
}

function openDeleteModal(call) {
  state.pendingDeleteId = call.id;
  $('confirmDesc').textContent = `سيتم حذف «${call.title}» والملف الصوتي المرتبط به نهائياً من السيرفر.`;
  $('confirmModal').classList.remove('hidden');
}

function closeDeleteModal() {
  state.pendingDeleteId = null;
  $('confirmModal').classList.add('hidden');
}

async function confirmDeleteCall() {
  const id = state.pendingDeleteId;
  closeDeleteModal();
  if (!id) return;
  try {
    await api(`/api/calls/${id}`, { method: 'DELETE' });
    state.selectedCallId = null;
    $('callDetailPane').innerHTML = `<div class="empty-state"><p class="empty-title">تم حذف التسجيل.</p></div>`;
    loadLibrary();
    showToast('تم حذف التسجيل والملف الصوتي نهائياً.');
  } catch (err) {
    showToast(err.message);
  }
}

// ---- Settings & Languages ----
function renderLanguagesCatalog() {
  const q = ($('langSearch').value || '').trim().toLowerCase();
  const filtered = state.languages.filter(
    (l) => !q || l.name.toLowerCase().includes(q) || l.englishName.toLowerCase().includes(q) || l.code.includes(q)
  );
  $('langCount').textContent = state.languages.length;
  const grid = $('languagesGrid');
  grid.innerHTML = filtered
    .map(
      (l) => `
      <div class="lang-card">
        <div class="lang-card-top">
          <span>${l.flag} ${escapeHtml(l.name)} <small style="color:var(--ink-muted)">(${l.englishName})</small></span>
          <button class="mini-btn" type="button" data-speak="${escapeHtml(l.consentText)}" data-lang="${l.code}">استماع</button>
        </div>
        <p class="lang-card-consent" dir="${l.dir}">${escapeHtml(l.consentText)}</p>
      </div>`
    )
    .join('');
  bindBubbleActions(grid);
}

function renderProviderStatus(providers, pipeline) {
  const grid = $('providersGrid');
  if (!grid || !providers) return;
  const items = [
    ['محرك الترجمة الفعال', providers.activeTranslationEngine],
    ['Twilio Voice / Merge', providers.twilioConfigured ? 'مفعّل' : 'وضع التجربة'],
    ['Gemini AI', providers.geminiConfigured ? 'متصل' : 'غير مضبوط'],
    ['OpenAI', providers.openaiConfigured ? 'متصل' : 'غير مضبوط'],
    ['Deepgram STT', providers.deepgramConfigured ? 'متصل' : 'غير مضبوط'],
    ['ElevenLabs TTS', providers.elevenLabsConfigured ? 'متصل' : 'غير مضبوط'],
    ['محرك النطق الفعال', providers.activeTtsEngine || 'client-tts'],
  ];
  if (pipeline) {
    items.push(['مسار الصوت الحي (STT)', pipeline.sttEngine]);
    items.push(['الجلسات الصوتية النشطة', String(pipeline.activeCount)]);
    items.push(['حزم الصوت المستقبلة', String(pipeline.packetsReceived)]);
  }
  grid.innerHTML = items
    .map(([k, v]) => `<div class="provider-item"><strong>${escapeHtml(k)}</strong><span>${escapeHtml(v)}</span></div>`)
    .join('');
}

// ---- Bootstrap ----
async function init() {
  initTheme();
  initTabs();

  try {
    const [health, langsData] = await Promise.all([api('/api/health'), api('/api/languages')]);
    state.languages = langsData.languages;
    state.phrases = langsData.phrases;
    state.langMap = new Map(state.languages.map((l) => [l.code, l]));

    $('serverStatus').classList.add('online');
    $('serverStatusText').textContent = `متصل · ${health.providers.activeTranslationEngine}`;

    populateLanguageSelect($('f2fSourceLang'), 'ar');
    populateLanguageSelect($('f2fTargetLang'), 'ja');
    populateLanguageSelect($('callSourceLang'), 'ar');
    populateLanguageSelect($('callTargetLang'), 'ja');
    populateLanguageSelect($('contactLangSelect'), 'en');

    renderQuickPhrases();
    renderLanguagesCatalog();
    renderProviderStatus(health.providers, health.pipeline);
    refreshConsentPreview();
    loadContacts();
    loadLibrary();
  } catch (err) {
    $('serverStatusText').textContent = 'غير متصل بالسيرفر';
    showToast(`خطأ أثناء التهيئة: ${err.message}`);
  }

  // Phrase category pills
  $('phraseCats').querySelectorAll('.cat-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.phraseCategory = btn.dataset.cat;
      $('phraseCats').querySelectorAll('.cat-pill').forEach((b) => b.classList.toggle('active', b === btn));
      renderQuickPhrases();
    });
  });

  // Face-to-Face bindings
  $('f2fSourceLang').addEventListener('change', renderQuickPhrases);
  $('f2fSourceSend').addEventListener('click', () => {
    const val = $('f2fSourceInput').value;
    $('f2fSourceInput').value = '';
    translateF2F('source', val);
  });
  $('f2fTargetSend').addEventListener('click', () => {
    const val = $('f2fTargetInput').value;
    $('f2fTargetInput').value = '';
    translateF2F('target', val);
  });
  $('f2fSourceInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('f2fSourceSend').click(); });
  $('f2fTargetInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('f2fTargetSend').click(); });
  $('f2fSourceMic').addEventListener('click', () => startSpeechInput($('f2fSourceLang').value, $('f2fSourceInput'), $('f2fSourceMic'), (t) => translateF2F('source', t)));
  $('f2fTargetMic').addEventListener('click', () => startSpeechInput($('f2fTargetLang').value, $('f2fTargetInput'), $('f2fTargetMic'), (t) => translateF2F('target', t)));
  $('swapLangsBtn').addEventListener('click', () => {
    const a = $('f2fSourceLang').value;
    $('f2fSourceLang').value = $('f2fTargetLang').value;
    $('f2fTargetLang').value = a;
    renderQuickPhrases();
  });
  $('flipToggleBtn').addEventListener('click', () => {
    const card = $('targetSpeakerCard');
    const flipped = card.classList.toggle('flipped');
    $('flipToggleBtn').setAttribute('aria-pressed', flipped ? 'true' : 'false');
  });
  $('saveF2FBtn').addEventListener('click', saveF2FSession);
  $('clearF2FBtn').addEventListener('click', () => { state.f2fSegments = []; renderF2FFeed(); });

  // Live Call bindings
  $('callPhoneInput').addEventListener('input', async () => {
    const phone = $('callPhoneInput').value.trim();
    const badge = $('detectedLangBadge');
    if (phone.startsWith('+') && phone.length >= 3) {
      const det = await api(`/api/languages/detect?phone=${encodeURIComponent(phone)}`).catch(() => null);
      if (det?.detectedLang) {
        $('callTargetLang').value = det.detectedLang;
        const lang = getLang(det.detectedLang);
        badge.textContent = `تم الكشف: ${lang.flag} ${lang.name}`;
        badge.classList.remove('hidden');
      }
    } else {
      badge.classList.add('hidden');
    }
    refreshConsentPreview();
  });
  $('callSourceLang').addEventListener('change', refreshConsentPreview);
  $('callTargetLang').addEventListener('change', refreshConsentPreview);
  $('previewAllConsentBtn').addEventListener('click', () => {
    speakSequence(state._consentPlan?.announcements || []);
  });
  $('startCallBtn').addEventListener('click', startLiveCall);
  $('announceAndRecordBtn').addEventListener('click', announceAndStartRecording);
  $('endCallBtn').addEventListener('click', endLiveCall);
  $('utteranceSpeaker').addEventListener('change', renderCallQuickChips);
  $('sendUtteranceBtn').addEventListener('click', sendUtterance);
  $('utteranceInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendUtterance(); });
  $('toggleSourceTranslateBtn').addEventListener('click', () => toggleCallTranslate('source'));
  $('toggleTargetTranslateBtn').addEventListener('click', () => toggleCallTranslate('target'));

  // Quick Contacts bindings
  $('toggleAddContactBtn').addEventListener('click', () => {
    $('addContactForm').classList.toggle('hidden');
  });
  $('addContactForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = $('contactNameInput').value.trim();
    const phone = $('contactPhoneInput').value.trim();
    const preferredLang = $('contactLangSelect').value;
    if (!name || !phone) return;
    try {
      await api('/api/contacts', {
        method: 'POST',
        body: JSON.stringify({ name, phone, preferredLang }),
      });
      $('contactNameInput').value = '';
      $('contactPhoneInput').value = '';
      $('addContactForm').classList.add('hidden');
      showToast('تم حفظ جهة الاتصال.');
      loadContacts();
    } catch (err) {
      showToast(err.message);
    }
  });

  // Library bindings
  $('librarySearch').addEventListener('input', loadLibrary);
  $('importAudioInput').addEventListener('change', (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (file) handleImportAudio(file);
  });
  $('libraryFilters').querySelectorAll('.cat-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.libraryMode = btn.dataset.mode;
      $('libraryFilters').querySelectorAll('.cat-pill').forEach((b) => b.classList.toggle('active', b === btn));
      loadLibrary();
    });
  });

  // Settings bindings
  $('autoSpeakSelect').addEventListener('change', (e) => { state.autoSpeak = e.target.value === 'true'; });
  $('speechRateSlider').addEventListener('input', (e) => {
    state.speechRate = Number(e.target.value);
    $('speechRateVal').textContent = `${state.speechRate.toFixed(2)}x`;
  });
  $('langSearch').addEventListener('input', renderLanguagesCatalog);

  // Modal bindings
  $('confirmCancelBtn').addEventListener('click', closeDeleteModal);
  $('confirmOkBtn').addEventListener('click', confirmDeleteCall);
  $('confirmModal').addEventListener('click', (e) => { if (e.target === $('confirmModal')) closeDeleteModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDeleteModal(); });
}

document.addEventListener('DOMContentLoaded', () => {
  init();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
});
