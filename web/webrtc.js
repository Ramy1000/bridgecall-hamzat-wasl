'use strict';

/**
 * BridgeCall (همزة وصل) — Secure WebRTC Internet Calling Client (Audio & Video)
 * Differentiators:
 *  - No phone number needed: 6-char room code or shareable invite link (?room=CODE)
 *  - Optional scrypt-hashed PIN lock on private rooms
 *  - SAS Short Authentication String (4 digits + 4 emojis) anti-MITM fingerprint
 *  - Ephemeral Zero-Retention mode (default ON: zero disk/DB storage)
 *  - Mutual Recording Consent Handshake (both parties must explicitly approve!)
 *  - Accessibility A+ Giant Captions + Type-to-Voice for Deaf/Noisy environments
 *  - One-tap SOS Emergency Card broadcast translated into peer's language
 *  - Live network RTT quality indicator
 */
(function () {
  const rtcState = {
    ws: null,
    pc: null,
    localStream: null,
    remoteStream: null,
    room: null,
    peerId: null,
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    micOn: true,
    camOn: true,
    largeCaptions: false,
    autoSpeak: true,
    statsTimer: null,
    recognition: null,
  };

  const $ = (id) => document.getElementById(id);

  function notify(msg) {
    if (typeof window.showToast === 'function') window.showToast(msg);
  }

  function escapeText(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function speakLocal(text, langCode) {
    if (!rtcState.autoSpeak || !('speechSynthesis' in window) || !text) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const map = { ar: 'ar-EG', en: 'en-US', ja: 'ja-JP', fr: 'fr-FR', es: 'es-ES', de: 'de-DE', tr: 'tr-TR', zh: 'zh-CN', ko: 'ko-KR', it: 'it-IT', pt: 'pt-BR', ru: 'ru-RU', hi: 'hi-IN', id: 'id-ID' };
      u.lang = map[langCode] || langCode;
      window.speechSynthesis.speak(u);
    } catch {}
  }

  function appendCaption({ displayName, origLang, text, translatedText, targetLang, isSos = false }) {
    const feed = $('rtcCaptionsFeed');
    if (!feed) return;
    const empty = feed.querySelector('.empty-state');
    if (empty) empty.remove();
    const div = document.createElement('div');
    div.className = `bubble ${isSos ? 'system' : 'source'}`;
    div.innerHTML = `
      <div class="bubble-meta">
        <span><strong>${isSos ? '🚨 طوارئ · ' : ''}${escapeText(displayName)}</strong> · ${escapeText(origLang)}</span>
        <button class="mini-btn" type="button">استماع</button>
      </div>
      <p class="bubble-orig" dir="auto">${escapeText(text)}</p>
      ${translatedText ? `<p class="bubble-trans" dir="auto">${escapeText(translatedText)}</p>` : ''}
    `;
    div.querySelector('button').addEventListener('click', () => {
      speakLocal(translatedText || text, translatedText ? targetLang : origLang);
    });
    feed.appendChild(div);
    feed.scrollTop = feed.scrollHeight;
  }

  function sendWs(payload) {
    if (rtcState.ws && rtcState.ws.readyState === WebSocket.OPEN) {
      rtcState.ws.send(JSON.stringify(payload));
    }
  }

  function updateRoomUI() {
    const room = rtcState.room;
    const lobby = $('rtcLobbyView');
    const stage = $('rtcCallStage');
    if (!room) {
      lobby?.classList.remove('hidden');
      stage?.classList.add('hidden');
      return;
    }
    lobby?.classList.add('hidden');
    stage?.classList.remove('hidden');

    $('rtcActiveCode').textContent = room.code;
    $('rtcActiveTitle').textContent = room.title;
    $('rtcSasBadge').textContent = `🔐 بصمة الأمان: ${room.safetyFingerprint?.label || '—'}`;
    $('rtcPeerCount').textContent = `${room.participantCount}/${room.maxParticipants} متصل`;

    const ephBadge = $('rtcEphemeralBadge');
    if (ephBadge) {
      ephBadge.textContent = room.ephemeral ? '🔒 مؤقت (لا يُحفَظ)' : '💾 قابل للتسجيل بموافقة';
      ephBadge.className = `badge ${room.ephemeral ? 'badge-consent' : 'badge-warn'}`;
    }

    const ephBtn = $('rtcToggleEphemeralBtn');
    if (ephBtn) ephBtn.textContent = room.ephemeral ? 'إيقاف الوضع المؤقت' : 'تفعيل الوضع المؤقت';

    const recBadge = $('rtcRecBadge');
    if (recBadge) {
      recBadge.classList.toggle('hidden', room.recordingState !== 'recording');
    }

    const consentBtn = $('rtcRequestConsentBtn');
    if (consentBtn) {
      consentBtn.disabled = room.ephemeral || room.recordingState === 'pending_consent';
      consentBtn.textContent = room.recordingState === 'recording'
        ? 'إيقاف التسجيل'
        : room.recordingState === 'pending_consent'
          ? 'بانتظار موافقة الطرف الآخر...'
          : 'طلب تسجيل بموافقة الطرفين';
    }
  }

  function startStatsMonitor() {
    stopStatsMonitor();
    rtcState.statsTimer = setInterval(async () => {
      const pill = $('rtcQualityPill');
      if (!rtcState.pc || !pill) return;
      try {
        const stats = await rtcState.pc.getStats();
        let rttMs = null;
        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.currentRoundTripTime !== undefined) {
            rttMs = Math.round(report.currentRoundTripTime * 1000);
          }
        });
        if (rttMs !== null) {
          pill.textContent = rttMs < 120 ? `ممتاز · ${rttMs}ms` : rttMs < 280 ? `جيد · ${rttMs}ms` : `ضعيف · ${rttMs}ms`;
        } else {
          pill.textContent = rtcState.pc.connectionState || 'متصل بالإشارة';
        }
      } catch {
        // ignore stats failures
      }
    }, 2500);
  }

  function stopStatsMonitor() {
    if (rtcState.statsTimer) {
      clearInterval(rtcState.statsTimer);
      rtcState.statsTimer = null;
    }
  }

  async function ensureLocalMedia(mode) {
    if (rtcState.localStream) return rtcState.localStream;
    if (!navigator.mediaDevices?.getUserMedia) {
      notify('الميكروفون/الكاميرا غير متاحين — يمكنك استخدام الترجمة النصية الفورية.');
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: mode === 'video' ? { facingMode: 'user' } : false,
      });
      rtcState.localStream = stream;
      const localVideo = $('rtcLocalVideo');
      if (localVideo) {
        localVideo.srcObject = stream;
        localVideo.muted = true;
      }
      return stream;
    } catch {
      notify('لم يتم منح إذن الكاميرا أو المايك — تعمل الغرفة بوضع النص والصوت المترجم.');
      return null;
    }
  }

  function createPeerConnection(remotePeerId) {
    if (rtcState.pc) {
      try { rtcState.pc.close(); } catch {}
    }
    const pc = new RTCPeerConnection({ iceServers: rtcState.iceServers });
    rtcState.pc = pc;

    if (rtcState.localStream) {
      rtcState.localStream.getTracks().forEach((track) => pc.addTrack(track, rtcState.localStream));
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendWs({ type: 'ice', to: remotePeerId, payload: ev.candidate });
      }
    };

    pc.ontrack = (ev) => {
      const remoteVideo = $('rtcRemoteVideo');
      if (remoteVideo && ev.streams && ev.streams[0]) {
        rtcState.remoteStream = ev.streams[0];
        remoteVideo.srcObject = ev.streams[0];
      }
    };

    pc.onconnectionstatechange = () => {
      const pill = $('rtcQualityPill');
      if (pill) pill.textContent = pc.connectionState === 'connected' ? 'اتصال مشفّر مباشر' : pc.connectionState;
    };

    startStatsMonitor();
    return pc;
  }

  async function connectRoom({ code, displayName, lang, pin, mode }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) return notify('أدخل كود الغرفة أولاً.');

    // Fetch room info & verify PIN safely before opening WebSocket
    const metaRes = await fetch(`/api/rooms/${encodeURIComponent(cleanCode)}`);
    if (!metaRes.ok) {
      const err = await metaRes.json().catch(() => ({}));
      return notify(err.error || 'الغرفة غير موجودة أو انتهت صلاحيتها.');
    }
    const meta = await metaRes.json();
    if (meta.room.pinRequired) {
      const pinRes = await fetch(`/api/rooms/${encodeURIComponent(cleanCode)}/verify-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      if (!pinRes.ok) {
        const err = await pinRes.json().catch(() => ({}));
        return notify(err.error || 'الرمز السري للغرفة غير صحيح.');
      }
    }

    rtcState.iceServers = meta.iceServers || rtcState.iceServers;
    await ensureLocalMedia(mode || meta.room.mode);

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws/rooms/${encodeURIComponent(cleanCode)}`);
    rtcState.ws = ws;

    ws.onopen = () => {
      rtcState.peerId = `peer_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      sendWs({
        type: 'join',
        peerId: rtcState.peerId,
        displayName: displayName || 'مشارك',
        lang: lang || 'ar',
        pin: pin || '',
        camOn: (mode || meta.room.mode) === 'video',
      });
    };

    ws.onmessage = async (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }

      if (msg.type === 'room_error') {
        notify(msg.error || 'خطأ في الغرفة.');
        return;
      }

      if (msg.type === 'joined' || msg.type === 'room_state' || msg.type === 'ephemeral_updated' || msg.type === 'recording_stopped') {
        rtcState.room = msg.room;
        updateRoomUI();
        if (msg.type === 'ephemeral_updated') {
          notify(msg.ephemeral ? 'تم تفعيل الوضع المؤقت — لا يُحفَظ أي تسجيل أو نص.' : 'تم إيقاف الوضع المؤقت — يمكن الآن طلب التسجيل بموافقة الطرفين.');
        } else if (msg.type === 'recording_stopped') {
          notify('تم إيقاف التسجيل.');
        }
        return;
      }

      if (msg.type === 'room_closed') {
        notify('تم إغلاق الغرفة الآمنة.');
        leaveRoom();
        return;
      }

      if (msg.type === 'peer_joined') {
        rtcState.room = msg.room;
        updateRoomUI();
        notify('انضم الطرف الآخر إلى المكالمة.');
        const pc = createPeerConnection(msg.peerId);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendWs({ type: 'offer', to: msg.peerId, payload: offer });
        return;
      }

      if (msg.type === 'offer') {
        const pc = createPeerConnection(msg.from);
        await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendWs({ type: 'answer', to: msg.from, payload: answer });
        return;
      }

      if (msg.type === 'answer' && rtcState.pc) {
        await rtcState.pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
        return;
      }

      if (msg.type === 'ice' && rtcState.pc && msg.payload) {
        try { await rtcState.pc.addIceCandidate(new RTCIceCandidate(msg.payload)); } catch {}
        return;
      }

      if (msg.type === 'consent_requested') {
        rtcState.room = msg.room;
        updateRoomUI();
        if (msg.from !== rtcState.peerId) {
          const myLang = $('rtcMyLang')?.value || 'ar';
          const text = msg.consentTexts?.[myLang] || msg.consentTexts?.en || 'الطرف الآخر يطلب الموافقة على تسجيل هذه المكالمة.';
          $('rtcConsentModalText').textContent = text;
          $('rtcConsentModal').classList.remove('hidden');
          speakLocal(text, myLang);
        } else if (msg.started) {
          notify('تمت الموافقة — بدأ التسجيل.');
        } else {
          notify('تم إرسال طلب الموافقة للطرف الآخر بلغته.');
        }
        return;
      }

      if (msg.type === 'consent_updated') {
        rtcState.room = msg.room;
        updateRoomUI();
        $('rtcConsentModal')?.classList.add('hidden');
        if (msg.rejected) notify('رفض أحد الأطراف التسجيل — لن يتم تسجيل المكالمة.');
        else if (msg.started) notify('وافق جميع الأطراف — بدأ التسجيل بوضوح.');
        return;
      }

      if (msg.type === 'live_caption' || msg.type === 'sos_alert') {
        const myLang = $('rtcMyLang')?.value || 'ar';
        const translatedText = msg.from !== rtcState.peerId ? (msg.translations?.[myLang] || '') : (Object.values(msg.translations || {})[0] || '');
        appendCaption({
          displayName: msg.displayName,
          origLang: msg.origLang,
          text: msg.text,
          translatedText,
          targetLang: myLang,
          isSos: msg.type === 'sos_alert',
        });
        if (msg.from !== rtcState.peerId && (translatedText || msg.type === 'sos_alert')) {
          speakLocal(translatedText || msg.text, myLang);
        }
        return;
      }

      if (msg.type === 'peer_left') {
        rtcState.room = msg.room;
        updateRoomUI();
        notify('غادر الطرف الآخر المكالمة.');
        if (rtcState.pc) { rtcState.pc.close(); rtcState.pc = null; }
      }
    };
  }

  function leaveRoom() {
    sendWs({ type: 'leave' });
    stopStatsMonitor();
    if (rtcState.ws) { try { rtcState.ws.close(); } catch {} rtcState.ws = null; }
    if (rtcState.pc) { try { rtcState.pc.close(); } catch {} rtcState.pc = null; }
    if (rtcState.localStream) {
      rtcState.localStream.getTracks().forEach((t) => t.stop());
      rtcState.localStream = null;
    }
    rtcState.room = null;
    rtcState.peerId = null;
    if ($('rtcLocalVideo')) $('rtcLocalVideo').srcObject = null;
    if ($('rtcRemoteVideo')) $('rtcRemoteVideo').srcObject = null;
    if ($('rtcCaptionsFeed')) $('rtcCaptionsFeed').innerHTML = '';
    updateRoomUI();
  }

  function initWebRtcUI() {
    const langSel = $('rtcMyLang');
    if (!langSel) return;

    const LANG_OPTIONS = [
      ['ar', '🇪🇬 العربية'], ['en', '🇺🇸 English'], ['ja', '🇯🇵 日本語'], ['fr', '🇫🇷 Français'],
      ['es', '🇪🇸 Español'], ['de', '🇩🇪 Deutsch'], ['tr', '🇹🇷 Türkçe'], ['zh', '🇨🇳 中文'],
      ['ko', '🇰🇷 한국어'], ['it', '🇮🇹 Italiano'], ['pt', '🇧🇷 Português'], ['ru', '🇷🇺 Русский'],
      ['hi', '🇮🇳 हिन्दी'], ['id', '🇮🇩 Indonesia'],
    ];
    langSel.innerHTML = LANG_OPTIONS.map(([c, n]) => `<option value="${c}">${n}</option>`).join('');

    // Auto-fill ?room=CODE from invite link!
    const urlParams = new URLSearchParams(location.search);
    const inviteCode = urlParams.get('room');
    if (inviteCode) {
      $('rtcJoinCode').value = inviteCode.toUpperCase();
      document.querySelector('[data-tab="rtc"]')?.click();
    }

    $('rtcCreateBtn')?.addEventListener('click', async () => {
      try {
        const res = await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: $('rtcTitleInput').value.trim() || 'مكالمة همزة وصل الآمنة',
            mode: $('rtcModeSelect').value,
            pin: $('rtcPinInput').value.trim(),
            ephemeral: $('rtcEphemeralCheck').checked,
            creatorLang: $('rtcMyLang').value,
          }),
        });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'تعذر إنشاء الغرفة.');
        $('rtcJoinCode').value = data.room.code;
        await connectRoom({
          code: data.room.code,
          displayName: $('rtcNameInput').value.trim() || 'المضيف',
          lang: $('rtcMyLang').value,
          pin: $('rtcPinInput').value.trim(),
          mode: $('rtcModeSelect').value,
        });
        notify(`تم إنشاء الغرفة الآمنة: ${data.room.code}`);
      } catch (err) {
        notify(`خطأ: ${err.message}`);
      }
    });

    $('rtcJoinBtn')?.addEventListener('click', () => {
      connectRoom({
        code: $('rtcJoinCode').value,
        displayName: $('rtcNameInput').value.trim() || 'ضيف',
        lang: $('rtcMyLang').value,
        pin: $('rtcJoinPin').value.trim(),
      });
    });

    $('rtcCopyInviteBtn')?.addEventListener('click', async () => {
      if (!rtcState.room) return;
      const link = `${location.origin}/?room=${rtcState.room.code}`;
      if (navigator.share) {
        navigator.share({ title: 'دعوة مكالمة همزة وصل', text: `انضم لمكالمة مترجمة آمنة (كود: ${rtcState.room.code})`, url: link }).catch(() => {});
      } else {
        await navigator.clipboard?.writeText(link).catch(() => {});
        notify(`تم نسخ رابط الغرفة: ${rtcState.room.code}`);
      }
    });

    $('rtcMuteBtn')?.addEventListener('click', () => {
      rtcState.micOn = !rtcState.micOn;
      rtcState.localStream?.getAudioTracks().forEach((t) => { t.enabled = rtcState.micOn; });
      $('rtcMuteBtn').textContent = rtcState.micOn ? 'كتم المايك' : 'تشغيل المايك';
      sendWs({ type: 'peer_state', patch: { micOn: rtcState.micOn } });
    });

    $('rtcCamBtn')?.addEventListener('click', () => {
      rtcState.camOn = !rtcState.camOn;
      rtcState.localStream?.getVideoTracks().forEach((t) => { t.enabled = rtcState.camOn; });
      $('rtcCamBtn').textContent = rtcState.camOn ? 'إيقاف الكاميرا' : 'تشغيل الكاميرا';
      sendWs({ type: 'peer_state', patch: { camOn: rtcState.camOn } });
    });

    $('rtcToggleEphemeralBtn')?.addEventListener('click', () => {
      if (!rtcState.room) return;
      sendWs({ type: 'ephemeral_toggle', ephemeral: !rtcState.room.ephemeral });
    });

    $('rtcRequestConsentBtn')?.addEventListener('click', () => {
      if (!rtcState.room) return;
      if (rtcState.room.recordingState === 'recording') {
        sendWs({ type: 'recording_stop' });
      } else {
        sendWs({ type: 'consent_request' });
      }
    });

    $('rtcConsentApproveBtn')?.addEventListener('click', () => {
      sendWs({ type: 'consent_response', approved: true });
      $('rtcConsentModal').classList.add('hidden');
    });

    $('rtcConsentDenyBtn')?.addEventListener('click', () => {
      sendWs({ type: 'consent_response', approved: false });
      $('rtcConsentModal').classList.add('hidden');
    });

    $('rtcLargeCaptionBtn')?.addEventListener('click', () => {
      rtcState.largeCaptions = !rtcState.largeCaptions;
      $('rtcCaptionsFeed')?.classList.toggle('captions-xl', rtcState.largeCaptions);
      $('rtcLargeCaptionBtn').textContent = rtcState.largeCaptions ? 'خط عادي' : 'خط كبير (A+)';
    });

    $('rtcSosBtn')?.addEventListener('click', () => {
      const lang = $('rtcMyLang').value;
      const msg = lang === 'ar'
        ? 'من فضلك أحتاج مساعدة طبية أو مستشفى قريب.'
        : 'Please, I need medical help or a nearby hospital.';
      sendWs({ type: 'sos_alert', lang, text: msg });
      notify('تم إرسال بطاقة الطوارئ مترجمة للطرف الآخر.');
    });

    $('rtcSendCaptionBtn')?.addEventListener('click', () => {
      const input = $('rtcCaptionInput');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      sendWs({ type: 'live_caption', lang: $('rtcMyLang').value, text });
    });

    $('rtcCaptionInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('rtcSendCaptionBtn')?.click();
    });

    $('rtcLeaveBtn')?.addEventListener('click', leaveRoom);
  }

  document.addEventListener('DOMContentLoaded', initWebRtcUI);
})();
