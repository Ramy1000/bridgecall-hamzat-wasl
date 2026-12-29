'use strict';

/**
 * BridgeCall v2.0 — Phone-Linked Multilingual Messenger
 * WhatsApp/Messenger-style accounts tied to phone numbers, search by phone/@handle,
 * auto-translated messages & smart voice notes, uncompressed file sharing with
 * built-in sandboxed preview & SHA-256 checksum, pinned decisions vault,
 * priority flags, No-Forward lock, chat lock PIN, TTL auto-expiry, and 1-click WebRTC calls.
 */
(function () {
  const TOKEN_KEY = 'bridgecall_messenger_token';
  const LANGS = [
    ['ar', '🇪🇬 العربية'], ['en', '🇺🇸 English'], ['ja', '🇯🇵 日本語'], ['fr', '🇫🇷 Français'],
    ['es', '🇪🇸 Español'], ['de', '🇩🇪 Deutsch'], ['tr', '🇹🇷 Türkçe'], ['zh', '🇨🇳 中文'],
    ['ko', '🇰🇷 한국어'], ['it', '🇮🇹 Italiano'], ['pt', '🇧🇷 Português'], ['ru', '🇷🇺 Русский'],
    ['hi', '🇮🇳 हिन्दी'], ['id', '🇮🇩 Indonesia'],
  ];
  const LANG_MAP = Object.fromEntries(LANGS);
  const BCP47_MAP = {
    ar: 'ar-EG', en: 'en-US', ja: 'ja-JP', fr: 'fr-FR', es: 'es-ES', de: 'de-DE',
    tr: 'tr-TR', zh: 'zh-CN', ko: 'ko-KR', it: 'it-IT', pt: 'pt-BR', ru: 'ru-RU', hi: 'hi-IN', id: 'id-ID',
  };

  const state = {
    token: localStorage.getItem(TOKEN_KEY) || '',
    user: null,
    ws: null,
    conversations: [],
    activeConv: null,
    unlockedConvs: new Set(),
    messages: [],
    replyTo: null,
    pendingPhone: '',
    typingTimer: null,
    peerTyping: {},
    voiceRec: null,
    voiceChunks: [],
    voiceStartedAt: 0,
    voiceTranscript: '',
    voiceSpeechRec: null,
    incomingCall: null,
    drawerOpen: false,
    drawerTab: 'files',
  };

  const $ = (id) => document.getElementById(id);

  function notify(msg) {
    if (typeof window.showToast === 'function') window.showToast(msg);
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatBytes(n) {
    if (!n) return '0 B';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatTime(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function speakText(text, langCode) {
    if (!text || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = BCP47_MAP[langCode] || langCode || 'ar-EG';
      window.speechSynthesis.speak(u);
    } catch {}
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.json);
    }
    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  function authFileUrl(url) {
    if (!url || !state.token) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}token=${encodeURIComponent(state.token)}`;
  }

  function connectWs() {
    if (state.ws) {
      try { state.ws.close(); } catch {}
      state.ws = null;
    }
    if (!state.token) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws/chat?token=${encodeURIComponent(state.token)}`);
    state.ws = ws;

    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }

      if (msg.type === 'presence') {
        for (const c of state.conversations) {
          if (c.peer && c.peer.id === msg.userId) c.peer.online = Boolean(msg.online);
        }
        renderConversations();
        if (state.activeConv?.peer?.id === msg.userId) {
          state.activeConv.peer.online = Boolean(msg.online);
          renderChatHeader();
        }
        return;
      }

      if (msg.type === 'typing' && msg.conversationId) {
        state.peerTyping[msg.conversationId] = Boolean(msg.typing);
        if (state.activeConv?.id === msg.conversationId) renderChatHeader();
        return;
      }

      if (msg.type === 'chat_message') {
        const isCurrent = state.activeConv?.id === msg.conversationId;
        if (isCurrent) {
          if (!state.messages.some((m) => m.id === msg.message.id)) {
            state.messages.push(msg.message);
            renderMessages();
          }
          if (msg.message.senderId !== state.user?.id) {
            api(`/api/conversations/${msg.conversationId}/read`, { method: 'POST' }).catch(() => {});
          }
          if (state.drawerOpen && state.drawerTab === 'files' && msg.message.attachment) {
            loadDrawerContent();
          }
        }
        loadConversations();
        return;
      }

      if (msg.type === 'message_updated') {
        if (state.activeConv?.id === msg.conversationId) {
          const idx = state.messages.findIndex((m) => m.id === msg.message.id);
          if (idx !== -1) state.messages[idx] = msg.message;
          renderMessages();
          if (state.drawerOpen && state.drawerTab === 'decisions') loadDrawerContent();
        }
        return;
      }

      if (msg.type === 'messages_read' && state.activeConv?.id === msg.conversationId) {
        for (const m of state.messages) {
          if (m.senderId === state.user?.id && !m.readAt) m.readAt = msg.readAt;
        }
        renderMessages();
        return;
      }

      if (msg.type === 'incoming_call') {
        state.incomingCall = msg;
        $('incomingCallTitle').textContent = `📞 مكالمة ${msg.mode === 'audio' ? 'صوتية' : 'فيديو'} من ${msg.caller?.displayName || 'مستخدم'}`;
        $('incomingCallMeta').textContent = `بصمة الأمان: ${msg.safetyFingerprint?.label || '—'} · كود الغرفة: ${msg.roomCode}`;
        $('incomingCallModal').classList.remove('hidden');
      }
    };
  }

  function showAuthView() {
    $('msgAuthView')?.classList.remove('hidden');
    $('msgAppView')?.classList.add('hidden');
  }

  function showAppView() {
    $('msgAuthView')?.classList.add('hidden');
    $('msgAppView')?.classList.remove('hidden');
    renderProfileBar();
  }

  function renderProfileBar() {
    if (!state.user) return;
    $('msgMeAvatar').textContent = (state.user.displayName || 'م').slice(0, 1).toUpperCase();
    $('msgMeAvatar').style.background = state.user.avatarColor || '#0b7a7f';
    $('msgMeName').textContent = state.user.displayName;
    const handlePart = state.user.handle ? `<bdi dir="ltr">@${esc(state.user.handle)}</bdi> · ` : '';
    $('msgMeMeta').innerHTML = `${handlePart}<bdi dir="ltr">${esc(state.user.phone)}</bdi>`;
    const privBtn = $('msgPrivacyBtn');
    privBtn.textContent = state.user.phoneVisible ? '🔓' : '🔒';
    privBtn.title = state.user.phoneVisible ? 'رقمك ظاهر — اضغط للإخفاء' : 'رقمك مخفي — اضغط للإظهار';
  }

  async function loadConversations() {
    if (!state.user) return;
    try {
      const data = await api('/api/conversations');
      state.conversations = data.conversations || [];
      renderConversations();
    } catch (err) {
      notify(err.message);
    }
  }

  function renderConversations() {
    const list = $('msgConvList');
    if (!list) return;
    if (!state.conversations.length) {
      list.innerHTML = '<div class="msg-side-empty">لا توجد محادثات بعد. ابحث برقم هاتف في الأعلى مثل <code>+81355501928</code> أو <code>@sarah</code>.</div>';
      return;
    }
    list.innerHTML = state.conversations.map((c) => {
      const peer = c.peer || {};
      const active = state.activeConv?.id === c.id ? 'active' : '';
      const last = c.lastMessage;
      let preview = 'ابدأ المحادثة...';
      if (last) {
        if (last.deletedForAll) preview = 'تم حذف هذه الرسالة';
        else if (last.kind === 'gif') preview = `🎬 ${last.bodyText || 'GIF'}`;
        else if (last.kind === 'voice') preview = `🎤 ${last.bodyText || 'رسالة صوتية'}`;
        else if (last.kind === 'file') preview = `📎 ${last.attachment?.originalName || last.bodyText}`;
        else if (last.kind === 'call') preview = `📞 ${last.bodyText}`;
        else preview = last.bodyText;
      }
      const flag = (LANG_MAP[peer.preferredLang] || peer.preferredLang || '').split(' ')[0];
      return `
        <button class="msg-conv-item ${active}" type="button" data-conv-id="${esc(c.id)}">
          <div class="msg-avatar" style="background:${esc(peer.avatarColor || '#0b7a7f')}">
            ${esc((peer.displayName || 'م').slice(0, 1).toUpperCase())}
            ${peer.online ? '<span class="msg-online-dot"></span>' : ''}
          </div>
          <div class="msg-conv-body">
            <div class="msg-conv-top">
              <strong>${esc(peer.displayName || 'مستخدم')} ${flag} ${c.locked ? '🔒' : ''}</strong>
              <span class="msg-conv-time">${esc(formatTime(last?.createdAt || c.updatedAt))}</span>
            </div>
            <div class="msg-conv-bottom">
              <span class="msg-conv-preview">${esc(preview)}</span>
              ${c.unreadCount > 0 ? `<span class="msg-unread-badge">${c.unreadCount}</span>` : ''}
            </div>
          </div>
        </button>
      `;
    }).join('');

    list.querySelectorAll('.msg-conv-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const conv = state.conversations.find((x) => x.id === btn.dataset.convId);
        if (conv) openConversation(conv);
      });
    });
  }

  async function renderUserSearch(query) {
    const box = $('msgSearchResults');
    if (!box) return;
    if (!query.trim()) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    try {
      const data = await api(`/api/users/search?q=${encodeURIComponent(query)}`);
      const users = data.users || [];
      box.classList.remove('hidden');
      if (!users.length) {
        box.innerHTML = '<div class="msg-side-empty">لم يُعثر على مستخدم بهذا الرقم أو المعرّف.</div>';
        return;
      }
      box.innerHTML = users.map((u) => `
        <div class="msg-search-item">
          <div class="msg-avatar sm" style="background:${esc(u.avatarColor || '#0b7a7f')}">${esc((u.displayName || '؟').slice(0, 1))}</div>
          <div class="msg-search-info">
            <strong>${esc(u.displayName)}</strong>
            <span dir="ltr">${esc(u.handle ? `@${u.handle} · ` : '')}${esc(u.phone)}</span>
          </div>
          <button class="btn btn-primary btn-sm" type="button" data-start-user="${esc(u.id)}">محادثة</button>
        </div>
      `).join('');
      box.querySelectorAll('[data-start-user]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const data = await api('/api/conversations', { method: 'POST', json: { peerId: btn.dataset.startUser } });
          $('msgUserSearchInput').value = '';
          box.classList.add('hidden');
          await loadConversations();
          openConversation(data.conversation);
        });
      });
    } catch (err) {
      notify(err.message);
    }
  }

  function renderChatHeader() {
    const conv = state.activeConv;
    if (!conv) return;
    const peer = conv.peer || {};
    $('msgPeerAvatar').textContent = (peer.displayName || '؟').slice(0, 1).toUpperCase();
    $('msgPeerAvatar').style.background = peer.avatarColor || '#0b7a7f';
    $('msgPeerName').textContent = peer.displayName || 'مستخدم';
    $('msgPeerLangBadge').textContent = LANG_MAP[peer.preferredLang] || peer.preferredLang || 'en';
    const isTyping = Boolean(state.peerTyping[conv.id]);
    $('msgPeerStatus').innerHTML = isTyping
      ? 'يكتب الآن...'
      : peer.online
        ? 'متصل الآن'
        : peer.handle
          ? `<bdi dir="ltr">@${esc(peer.handle)}</bdi>`
          : `<bdi dir="ltr">${esc(peer.phone || '')}</bdi>`;
  }

  async function openConversation(conv) {
    state.activeConv = conv;
    state.replyTo = null;
    updateReplyBar();
    $('msgEmptyChat').classList.add('hidden');
    $('msgActiveChat').classList.remove('hidden');
    $('msgAppView')?.classList.add('msg-chat-open');
    renderConversations();
    renderChatHeader();

    const needsUnlock = conv.locked && !state.unlockedConvs.has(conv.id);
    $('msgLockOverlay').classList.toggle('hidden', !needsUnlock);
    if (needsUnlock) {
      $('msgMessagesFeed').innerHTML = '';
      return;
    }

    await loadMessages();
    api(`/api/conversations/${conv.id}/read`, { method: 'POST' }).then(() => loadConversations()).catch(() => {});
    if (state.drawerOpen) loadDrawerContent();
  }

  async function loadMessages(searchQ = '') {
    if (!state.activeConv) return;
    const data = await api(`/api/conversations/${state.activeConv.id}/messages${searchQ ? `?q=${encodeURIComponent(searchQ)}` : ''}`);
    state.messages = data.messages || [];
    renderMessages();
  }

  function updateReplyBar() {
    const bar = $('msgReplyBar');
    if (!state.replyTo) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    $('msgReplyPreview').textContent = `رد على: ${state.replyTo.bodyText.slice(0, 80)}`;
  }

  function renderMessages() {
    const feed = $('msgMessagesFeed');
    if (!feed) return;
    if (!state.messages.length) {
      feed.innerHTML = '<div class="empty-state"><p class="empty-desc">لا توجد رسائل بعد. ابدأ بكتابة رسالة أو فويس مترجم أو إرسال ملف أصلي.</p></div>';
      return;
    }
    const myLang = state.user?.preferredLang || 'ar';

    feed.innerHTML = state.messages.map((m) => {
      const mine = m.senderId === state.user?.id;
      const gifUrl = m.kind === 'gif' ? (m.translations?._gifUrl || '') : '';
      const langEntries = Object.entries(m.translations || {}).filter(([k]) => !k.startsWith('_'));
      const transObj = Object.fromEntries(langEntries);
      const transText = !mine
        ? (transObj[myLang] || Object.values(transObj)[0] || '')
        : (Object.values(transObj)[0] || '');
      const statusIcon = mine ? (m.readAt ? '<span class="wa-ticks read">✓✓</span>' : m.deliveredAt ? '<span class="wa-ticks">✓✓</span>' : '<span class="wa-ticks">✓</span>') : '';
      const prioBadge = m.priority === 'urgent'
        ? '<span class="badge badge-rec">عاجل</span>'
        : m.priority === 'important'
          ? '<span class="badge badge-warn">مهم</span>'
          : '';
      const att = m.attachment;
      let attHtml = '';
      if (gifUrl && !m.deletedForAll) {
        attHtml = `<div class="msg-gif-card"><img src="${esc(gifUrl)}" alt="${esc(m.bodyText || 'GIF')}" loading="lazy" /></div>`;
      } else if (att && !m.deletedForAll) {
        if (m.kind === 'voice' || att.category === 'audio') {
          attHtml = `
            <div class="msg-voice-card">
              <audio controls preload="none" src="${esc(authFileUrl(att.previewUrl))}"></audio>
              <span class="msg-file-meta">فويس${m.voiceDurationSec ? ` · ${Math.round(m.voiceDurationSec)}ث` : ''}</span>
            </div>
          `;
        } else {
          attHtml = `
            <div class="msg-file-card">
              <div class="msg-file-icon" aria-hidden="true">📄</div>
              <div class="msg-file-info">
                <strong dir="ltr">${esc(att.originalName)}</strong>
                <span class="msg-file-meta"><bdi dir="ltr">${esc(formatBytes(att.sizeBytes))}</bdi> · أصلي</span>
              </div>
              <div class="msg-file-actions">
                ${att.previewSafe ? `<button class="mini-btn" type="button" data-preview-att="${esc(att.id)}">معاينة</button>` : `<a class="mini-btn" href="${esc(authFileUrl(att.downloadUrl))}" download>تحميل</a>`}
              </div>
            </div>
          `;
        }
      }
      const reactionsHtml = (m.reactions || []).map((r) => `
        <button class="msg-reaction-pill" type="button" data-react-id="${esc(m.id)}" data-emoji="${esc(r.emoji)}">${esc(r.emoji)} ${r.count}</button>
      `).join('');
      const hasMeta = m.isPinned || m.noForward || prioBadge;

      return `
        <div class="msg-bubble-row ${mine ? 'mine' : 'theirs'}">
          <div class="msg-bubble ${m.kind === 'gif' ? 'gif-bubble' : ''} ${m.kind === 'decision' ? 'decision' : ''} ${m.deletedForAll ? 'deleted' : ''}" data-bubble-id="${esc(m.id)}">
            ${m.replyTo ? `<div class="msg-quote">${esc(m.replyTo.deletedForAll ? 'رسالة محذوفة' : m.replyTo.bodyText)}</div>` : ''}
            ${hasMeta ? `<div class="msg-bubble-meta"><span>${m.isPinned ? '📌 مثبّت' : ''}${m.noForward ? ' 🚫' : ''}</span>${prioBadge}</div>` : ''}
            ${m.deletedForAll
              ? '<p class="msg-body">تم حذف هذه الرسالة</p>'
              : `
                ${attHtml}
                ${m.kind !== 'gif' ? `<p class="msg-body" dir="auto">${esc(m.bodyText)}</p>` : ''}
                ${transText && transText !== m.bodyText ? `<p class="msg-trans" dir="auto">${esc(transText)}</p>` : ''}
              `}
            <div class="msg-bubble-time">
              <span>${m.editedAt ? 'معدّلة · ' : ''}${esc(formatTime(m.createdAt))} ${statusIcon}</span>
            </div>
            ${reactionsHtml ? `<div class="msg-reactions-row">${reactionsHtml}</div>` : ''}
            ${!m.deletedForAll ? `
              <div class="msg-bubble-actions">
                <button type="button" data-listen-id="${esc(m.id)}" title="استماع بلغتي">🔊</button>
                <button type="button" data-reply-id="${esc(m.id)}" title="رد">↩</button>
                <button type="button" data-pin-id="${esc(m.id)}" title="تثبيت كقرار">📌</button>
                <button type="button" data-react-id="${esc(m.id)}" data-emoji="👍" title="إعجاب">👍</button>
                <button type="button" data-react-id="${esc(m.id)}" data-emoji="❤️" title="أحببت">❤️</button>
                ${mine ? `<button type="button" data-edit-id="${esc(m.id)}" title="تعديل">✏️</button><button type="button" data-del-id="${esc(m.id)}" title="حذف">🗑</button>` : ''}
              </div>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');

    feed.scrollTop = feed.scrollHeight;

    // Tap any bubble to cleanly toggle its action strip (WhatsApp/Telegram style)
    feed.querySelectorAll('.msg-bubble').forEach((b) => {
      b.addEventListener('click', (ev) => {
        if (ev.target.closest('button, a, audio')) return;
        const wasOpen = b.classList.contains('show-actions');
        feed.querySelectorAll('.msg-bubble.show-actions').forEach((x) => x.classList.remove('show-actions'));
        if (!wasOpen) b.classList.add('show-actions');
      });
    });

    feed.querySelectorAll('[data-listen-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = state.messages.find((x) => x.id === btn.dataset.listenId);
        if (!m) return;
        const text = m.translations?.[myLang] || Object.values(m.translations || {})[0] || m.bodyText;
        const lang = m.translations?.[myLang] ? myLang : m.origLang;
        speakText(text, lang);
      });
    });
    feed.querySelectorAll('[data-reply-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.replyTo = state.messages.find((x) => x.id === btn.dataset.replyId) || null;
        updateReplyBar();
        $('msgTextInput')?.focus();
      });
    });
    feed.querySelectorAll('[data-pin-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api(`/api/messages/${btn.dataset.pinId}/pin`, { method: 'POST' });
      });
    });
    feed.querySelectorAll('[data-react-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api(`/api/messages/${btn.dataset.reactId}/react`, { method: 'POST', json: { emoji: btn.dataset.emoji } });
      });
    });
    feed.querySelectorAll('[data-edit-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const m = state.messages.find((x) => x.id === btn.dataset.editId);
        if (!m) return;
        const nextText = window.prompt('تعديل الرسالة:', m.bodyText);
        if (!nextText || !nextText.trim()) return;
        await api(`/api/messages/${m.id}`, {
          method: 'PATCH',
          json: { bodyText: nextText.trim(), origLang: m.origLang, targetLang: state.activeConv?.peer?.preferredLang || 'en' },
        });
      });
    });
    feed.querySelectorAll('[data-del-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api(`/api/messages/${btn.dataset.delId}`, { method: 'DELETE' });
      });
    });
    feed.querySelectorAll('[data-preview-att]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = state.messages.find((x) => x.attachment?.id === btn.dataset.previewAtt);
        if (m?.attachment) openFilePreview(m.attachment);
      });
    });
  }

  async function openFilePreview(att) {
    $('filePreviewTitle').textContent = att.originalName;
    $('filePreviewMeta').innerHTML = `<bdi dir="ltr">${esc(formatBytes(att.sizeBytes))}</bdi> · <bdi dir="ltr">${esc(att.mimeType)}</bdi> · <bdi dir="ltr">SHA-256: ${esc(att.sha256Short)}</bdi>`;
    $('filePreviewDownloadBtn').href = authFileUrl(att.downloadUrl);
    const body = $('filePreviewBody');
    const previewUrl = authFileUrl(att.previewUrl);

    if (att.category === 'image') {
      body.innerHTML = `<img src="${esc(previewUrl)}" alt="${esc(att.originalName)}" style="max-width:100%;max-height:68vh;border-radius:10px" />`;
    } else if (att.category === 'audio') {
      body.innerHTML = `<audio controls style="width:100%" src="${esc(previewUrl)}"></audio>`;
    } else if (att.category === 'video') {
      body.innerHTML = `<video controls style="max-width:100%;max-height:68vh;border-radius:10px" src="${esc(previewUrl)}"></video>`;
    } else if (att.category === 'pdf') {
      body.innerHTML = `<iframe src="${esc(previewUrl)}" style="width:100%;height:68vh;border:0;border-radius:10px;background:#fff"></iframe>`;
    } else if (att.category === 'text') {
      body.innerHTML = '<div class="msg-side-empty">جاري تحميل محتوى الملف...</div>';
      try {
        const res = await fetch(previewUrl);
        const text = await res.text();
        body.innerHTML = `<pre class="file-text-viewer" dir="auto">${esc(text.slice(0, 60000))}</pre>`;
      } catch {
        body.innerHTML = '<div class="msg-side-empty">تعذر عرض الملف. استخدم زر التحميل.</div>';
      }
    } else {
      body.innerHTML = '<div class="msg-side-empty">هذا النوع من الملفات يُحمَّل مباشرة للحفاظ على الأمان.</div>';
    }
    $('filePreviewModal').classList.remove('hidden');
  }

  async function loadDrawerContent() {
    if (!state.activeConv) return;
    $('msgDrawerFiles').classList.toggle('hidden', state.drawerTab !== 'files');
    $('msgDrawerDecisions').classList.toggle('hidden', state.drawerTab !== 'decisions');
    $('msgDrawerPrivacy').classList.toggle('hidden', state.drawerTab !== 'privacy');
    document.querySelectorAll('[data-drawer]').forEach((b) => {
      b.classList.toggle('active', b.dataset.drawer === state.drawerTab);
    });

    if (state.drawerTab === 'files') {
      const data = await api(`/api/conversations/${state.activeConv.id}/files`);
      const files = data.files || [];
      $('msgDrawerFiles').innerHTML = files.length
        ? files.map((f) => `
          <div class="msg-vault-item">
            <strong>📎 ${esc(f.originalName)}</strong>
            <span class="msg-file-meta"><bdi dir="ltr">${esc(formatBytes(f.sizeBytes))}</bdi> · <bdi dir="ltr">${esc(f.sha256Short)}</bdi></span>
            <div style="display:flex;gap:6px;margin-top:6px">
              ${f.previewSafe ? `<button class="mini-btn" type="button" data-vault-preview="${esc(f.id)}">فتح ومعاينة</button>` : ''}
              <a class="mini-btn" href="${esc(authFileUrl(f.downloadUrl))}" download>تحميل</a>
            </div>
          </div>
        `).join('')
        : '<div class="msg-side-empty">لا توجد ملفات مشتركة بعد.</div>';
      $('msgDrawerFiles').querySelectorAll('[data-vault-preview]').forEach((b) => {
        b.addEventListener('click', () => {
          const att = files.find((x) => x.id === b.dataset.vaultPreview);
          if (att) openFilePreview(att);
        });
      });
    } else if (state.drawerTab === 'decisions') {
      const data = await api(`/api/conversations/${state.activeConv.id}/decisions`);
      const decisions = data.decisions || [];
      $('msgDrawerDecisions').innerHTML = `
        <button class="btn btn-soft btn-sm" id="msgExtractDecisionsBtn" type="button" style="width:100%;margin-bottom:10px">استخراج المهام تلقائياً</button>
        <div id="msgExtractedBox"></div>
        ${decisions.length
          ? decisions.map((d) => `<div class="msg-vault-item"><strong>📌 ${esc(formatTime(d.createdAt))}</strong><p dir="auto" style="margin:4px 0 0;font-size:0.86rem">${esc(d.bodyText)}</p></div>`).join('')
          : '<div class="msg-side-empty">ثبّت أي رسالة بزر 📌 لإضافتها لسجل القرارات.</div>'}
      `;
      $('msgExtractDecisionsBtn')?.addEventListener('click', async () => {
        const res = await api(`/api/conversations/${state.activeConv.id}/extract-decisions`, { method: 'POST' });
        $('msgExtractedBox').innerHTML = (res.actionItems || []).length
          ? `<div class="msg-vault-item"><strong>✅ مهام مستخرجة:</strong><ul style="padding-inline-start:18px;margin:6px 0 0;font-size:0.84rem">${res.actionItems.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`
          : '<div class="msg-side-empty">لم تظهر مهام واضحة بعد.</div>';
      });
    } else if (state.drawerTab === 'privacy') {
      $('msgTtlSelect').value = String(state.activeConv.ttlHours || 0);
    }
  }

  async function sendTextMessage(overrideText = null, overrideKind = 'text') {
    if (!state.activeConv) return;
    const input = $('msgTextInput');
    const text = (overrideText !== null ? overrideText : input.value).trim();
    if (!text) return;
    if (overrideText === null) input.value = '';
    try {
      await api(`/api/conversations/${state.activeConv.id}/messages`, {
        method: 'POST',
        json: {
          text,
          kind: overrideKind,
          origLang: state.user?.preferredLang || 'ar',
          targetLang: state.activeConv.peer?.preferredLang || 'en',
          priority: $('msgPrioritySelect')?.value || 'normal',
          noForward: Boolean($('msgNoForwardCheck')?.checked),
          replyToId: state.replyTo?.id || null,
        },
      });
      state.replyTo = null;
      updateReplyBar();
      $('msgPrioritySelect').value = 'normal';
      $('msgNoForwardCheck').checked = false;
    } catch (err) {
      notify(err.message);
    }
  }

  async function uploadChatFile(file, { kind = 'file', caption = '', durationSec = null } = {}) {
    if (!state.activeConv || !file) return;
    const buf = await file.arrayBuffer();
    const res = await fetch(`/api/conversations/${state.activeConv.id}/files`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${state.token}`,
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name || 'file'),
        'X-Message-Kind': kind,
        'X-Caption': encodeURIComponent(caption || ''),
        'X-Orig-Lang': state.user?.preferredLang || 'ar',
        'X-Duration-Sec': durationSec !== null ? String(durationSec) : '',
        'X-Priority': $('msgPrioritySelect')?.value || 'normal',
        'X-No-Forward': $('msgNoForwardCheck')?.checked ? 'true' : 'false',
      },
      body: buf,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'فشل رفع الملف');
    notify(kind === 'voice' ? 'تم إرسال الفويس مترجماً.' : `تم إرسال الملف الأصلي (${formatBytes(file.size)}).`);
  }

  async function toggleVoiceNote() {
    const btn = $('msgVoiceNoteBtn');
    if (state.voiceRec && state.voiceRec.state === 'recording') {
      state.voiceRec.stop();
      if (state.voiceSpeechRec) { try { state.voiceSpeechRec.stop(); } catch {} }
      btn.classList.remove('recording-pulse');
      btn.setAttribute('aria-label', 'فويس');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      return notify('الميكروفون غير متاح في هذا المتصفح.');
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.voiceChunks = [];
      state.voiceTranscript = '';
      state.voiceStartedAt = Date.now();
      const rec = new MediaRecorder(stream);
      state.voiceRec = rec;
      rec.ondataavailable = (ev) => { if (ev.data.size > 0) state.voiceChunks.push(ev.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(state.voiceChunks, { type: rec.mimeType || 'audio/webm' });
        const ext = (rec.mimeType || '').includes('mp4') ? 'm4a' : (rec.mimeType || '').includes('ogg') ? 'ogg' : 'webm';
        const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: blob.type });
        const dur = (Date.now() - state.voiceStartedAt) / 1000;
        await uploadChatFile(file, { kind: 'voice', caption: state.voiceTranscript.trim(), durationSec: dur });
      };
      rec.start();
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (SR) {
        const sr = new SR();
        sr.lang = BCP47_MAP[state.user?.preferredLang] || 'ar-EG';
        sr.continuous = true;
        sr.interimResults = false;
        sr.onresult = (ev) => {
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            state.voiceTranscript += ` ${ev.results[i][0].transcript}`;
          }
        };
        try { sr.start(); state.voiceSpeechRec = sr; } catch {}
      }
      btn.classList.add('recording-pulse');
      btn.setAttribute('aria-label', 'إيقاف وإرسال');
      notify('جاري تسجيل الفويس — اضغط الزر الأحمر للإرسال');
    } catch {
      notify('لم يتم منح إذن الميكروفون.');
    }
  }

  function dictateAndTranslate() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return notify('ميزة الإملاء الصوتي غير مدعومة في هذا المتصفح.');
    const sr = new SR();
    sr.lang = BCP47_MAP[state.user?.preferredLang] || 'ar-EG';
    sr.interimResults = false;
    notify('تكلّم الآن — سيتم تحويل كلامك لنص وإرساله مترجماً للطرف الآخر...');
    sr.onresult = (ev) => {
      const text = ev.results?.[0]?.[0]?.transcript || '';
      if (text) {
        $('msgTextInput').value = text;
        sendTextMessage(text);
      }
    };
    sr.onerror = () => notify('تعذر التقاط الصوت. حاول مرة أخرى.');
    sr.start();
  }

  async function startCallFromChat(mode) {
    if (!state.activeConv) return;
    try {
      const data = await api(`/api/conversations/${state.activeConv.id}/call`, { method: 'POST', json: { mode, ephemeral: true } });
      $('rtcJoinCode').value = data.room.code;
      document.querySelector('[data-tab="rtc"]')?.click();
      notify(`تم إنشاء مكالمة ${mode === 'audio' ? 'صوتية' : 'فيديو'} آمنة (كود: ${data.room.code}) وإرسال رنين للطرف الآخر!`);
    } catch (err) {
      notify(err.message);
    }
  }

  async function restoreSession() {
    if (!state.token) return showAuthView();
    try {
      const data = await api('/api/auth/me');
      state.user = data.user;
      showAppView();
      connectWs();
      await loadConversations();
      if (state.conversations.length > 0 && !state.activeConv) {
        openConversation(state.conversations[0]);
      }
    } catch {
      state.token = '';
      localStorage.removeItem(TOKEN_KEY);
      showAuthView();
    }
  }

  function init() {
    const sel = $('msgLangSelect');
    if (!sel) return;
    sel.innerHTML = LANGS.map(([c, label]) => `<option value="${c}">${label}</option>`).join('');

    $('msgRequestOtpBtn')?.addEventListener('click', async () => {
      try {
        const phone = $('msgPhoneInput').value.trim();
        const data = await api('/api/auth/request-otp', { method: 'POST', json: { phone } });
        state.pendingPhone = data.phone;
        $('msgLangSelect').value = data.detectedLang || 'ar';
        $('msgStepPhone').classList.add('hidden');
        $('msgStepOtp').classList.remove('hidden');
        $('msgOtpBanner').innerHTML = data.devOtpCode
          ? `🔐 وضع التجربة المحلي: كود التحقق هو <strong dir="ltr">${esc(data.devOtpCode)}</strong> (يُرسل عبر SMS عند ربط Twilio).`
          : `تم إرسال رمز التحقق برسالة SMS إلى <strong dir="ltr">${esc(data.phone)}</strong>.`;
        if (data.devOtpCode) $('msgOtpInput').value = data.devOtpCode;
      } catch (err) {
        notify(err.message);
      }
    });

    $('msgBackToPhoneBtn')?.addEventListener('click', () => {
      $('msgStepOtp').classList.add('hidden');
      $('msgStepPhone').classList.remove('hidden');
    });

    $('msgVerifyOtpBtn')?.addEventListener('click', async () => {
      try {
        const data = await api('/api/auth/verify-otp', {
          method: 'POST',
          json: {
            phone: state.pendingPhone || $('msgPhoneInput').value.trim(),
            code: $('msgOtpInput').value.trim(),
            displayName: $('msgDisplayNameInput').value.trim(),
            handle: $('msgHandleInput').value.trim(),
            preferredLang: $('msgLangSelect').value,
          },
        });
        state.token = data.token;
        state.user = data.user;
        localStorage.setItem(TOKEN_KEY, state.token);
        showAppView();
        connectWs();
        await loadConversations();
        if (state.conversations.length > 0 && window.innerWidth > 980) openConversation(state.conversations[0]);
        notify(`أهلاً بك يا ${state.user.displayName}!`);
      } catch (err) {
        notify(err.message);
      }
    });

    $('msgLogoutBtn')?.addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
      state.token = '';
      state.user = null;
      state.activeConv = null;
      localStorage.removeItem(TOKEN_KEY);
      if (state.ws) { try { state.ws.close(); } catch {} }
      showAuthView();
    });

    $('msgPrivacyBtn')?.addEventListener('click', async () => {
      if (!state.user) return;
      const nextVis = !state.user.phoneVisible;
      const data = await api('/api/users/me', { method: 'PATCH', json: { phoneVisible: nextVis } });
      state.user = data.user;
      renderProfileBar();
      notify(nextVis ? 'رقم هاتفك الآن ظاهر في البحث.' : 'تم إخفاء رقم هاتفك عن نتائج البحث العامة.');
    });

    const syncSendMic = () => {
      const hasText = Boolean($('msgTextInput')?.value.trim());
      $('msgSendBtn')?.classList.toggle('hidden', !hasText);
      $('msgVoiceNoteBtn')?.classList.toggle('hidden', hasText);
    };
    syncSendMic();

    $('msgUserSearchInput')?.addEventListener('input', (e) => renderUserSearch(e.target.value));
    $('msgMobileBackBtn')?.addEventListener('click', () => {
      $('msgAppView')?.classList.remove('msg-chat-open');
      $('msgHeaderMenu')?.classList.add('hidden');
      $('msgAttachSheet')?.classList.add('hidden');
      window.BridgeEmojiGif?.close();
    });
    if (window.BridgeEmojiGif) {
      window.BridgeEmojiGif.configure({
        onEmoji: (em) => {
          const inp = $('msgTextInput');
          if (!inp) return;
          inp.value = `${inp.value}${em}`;
          syncSendMic();
          inp.focus();
        },
        onGif: async ({ url, title }) => {
          if (!state.activeConv) return;
          try {
            await api(`/api/conversations/${state.activeConv.id}/messages`, {
              method: 'POST',
              json: {
                kind: 'gif',
                gifUrl: url,
                gifTitle: title || 'GIF',
                text: title || 'GIF',
                origLang: state.user?.preferredLang || 'ar',
                priority: $('msgPrioritySelect')?.value || 'normal',
                noForward: Boolean($('msgNoForwardCheck')?.checked),
              },
            });
            window.BridgeEmojiGif.close();
          } catch (err) {
            notify(err.message);
          }
        },
      });
    }
    $('msgEmojiBtn')?.addEventListener('click', () => {
      $('msgAttachSheet')?.classList.add('hidden');
      window.BridgeEmojiGif?.toggle('emoji');
    });
    $('msgGifBtn')?.addEventListener('click', () => {
      $('msgAttachSheet')?.classList.add('hidden');
      window.BridgeEmojiGif?.toggle('gif');
    });
    $('msgAttachToggleBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      window.BridgeEmojiGif?.close();
      $('msgAttachSheet')?.classList.toggle('hidden');
    });
    $('msgHeaderMoreBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      $('msgHeaderMenu')?.classList.toggle('hidden');
    });
    document.addEventListener('click', (ev) => {
      if (!ev.target.closest('#msgHeaderMenu, #msgHeaderMoreBtn')) {
        $('msgHeaderMenu')?.classList.add('hidden');
      }
      if (!ev.target.closest('#msgAttachSheet, #msgAttachToggleBtn')) {
        $('msgAttachSheet')?.classList.add('hidden');
      }
    });
    $('msgSendBtn')?.addEventListener('click', () => {
      window.BridgeEmojiGif?.close();
      $('msgAttachSheet')?.classList.add('hidden');
      sendTextMessage().then(syncSendMic);
    });
    $('msgTextInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        sendTextMessage().then(syncSendMic);
      }
    });
    $('msgTextInput')?.addEventListener('input', () => {
      syncSendMic();
      if (!state.ws || !state.activeConv || state.ws.readyState !== WebSocket.OPEN) return;
      state.ws.send(JSON.stringify({ type: 'typing', conversationId: state.activeConv.id, typing: true }));
      clearTimeout(state.typingTimer);
      state.typingTimer = setTimeout(() => {
        if (state.ws?.readyState === WebSocket.OPEN && state.activeConv) {
          state.ws.send(JSON.stringify({ type: 'typing', conversationId: state.activeConv.id, typing: false }));
        }
      }, 1500);
    });

    $('msgFileInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      $('msgAttachSheet')?.classList.add('hidden');
      if (!file) return;
      try {
        await uploadChatFile(file, { kind: 'file', caption: $('msgTextInput').value.trim() });
        $('msgTextInput').value = '';
        syncSendMic();
      } catch (err) {
        notify(err.message);
      }
    });

    $('msgVoiceNoteBtn')?.addEventListener('click', toggleVoiceNote);
    $('msgDictateBtn')?.addEventListener('click', () => {
      $('msgAttachSheet')?.classList.add('hidden');
      dictateAndTranslate();
    });
    $('msgReplyCancelBtn')?.addEventListener('click', () => { state.replyTo = null; updateReplyBar(); });
    $('msgCallAudioBtn')?.addEventListener('click', () => startCallFromChat('audio'));
    $('msgCallVideoBtn')?.addEventListener('click', () => startCallFromChat('video'));

    $('msgChatSearchToggleBtn')?.addEventListener('click', () => {
      $('msgHeaderMenu')?.classList.add('hidden');
      $('msgInChatSearchBar').classList.toggle('hidden');
      $('msgInChatSearchInput').focus();
    });
    $('msgInChatSearchCloseBtn')?.addEventListener('click', () => {
      $('msgInChatSearchBar').classList.add('hidden');
      $('msgInChatSearchInput').value = '';
      loadMessages('');
    });
    $('msgInChatSearchInput')?.addEventListener('input', (e) => loadMessages(e.target.value));

    $('msgDrawerToggleBtn')?.addEventListener('click', () => {
      $('msgHeaderMenu')?.classList.add('hidden');
      state.drawerTab = 'files';
      state.drawerOpen = true;
      $('msgDrawer').classList.remove('hidden');
      loadDrawerContent();
    });
    $('msgOpenPrivacyDrawerBtn')?.addEventListener('click', () => {
      $('msgHeaderMenu')?.classList.add('hidden');
      state.drawerTab = 'privacy';
      state.drawerOpen = true;
      $('msgDrawer').classList.remove('hidden');
      loadDrawerContent();
    });
    $('msgDrawerCloseBtn')?.addEventListener('click', () => {
      state.drawerOpen = false;
      $('msgDrawer').classList.add('hidden');
    });
    document.querySelectorAll('[data-drawer]').forEach((b) => {
      b.addEventListener('click', () => {
        state.drawerTab = b.dataset.drawer;
        loadDrawerContent();
      });
    });

    $('msgSaveConvPrivacyBtn')?.addEventListener('click', async () => {
      if (!state.activeConv) return;
      const data = await api(`/api/conversations/${state.activeConv.id}/settings`, {
        method: 'PATCH',
        json: { ttlHours: Number($('msgTtlSelect').value), pin: $('msgConvPinInput').value.trim() || undefined },
      });
      state.activeConv = data.conversation;
      state.unlockedConvs.add(data.conversation.id);
      $('msgConvPinInput').value = '';
      await loadConversations();
      notify('تم حفظ إعدادات خصوصية المحادثة.');
    });
    $('msgRemoveConvPinBtn')?.addEventListener('click', async () => {
      if (!state.activeConv) return;
      const data = await api(`/api/conversations/${state.activeConv.id}/settings`, {
        method: 'PATCH',
        json: { removePin: true },
      });
      state.activeConv = data.conversation;
      await loadConversations();
      notify('تمت إزالة قفل المحادثة.');
    });
    $('msgUnlockPinBtn')?.addEventListener('click', async () => {
      if (!state.activeConv) return;
      try {
        await api(`/api/conversations/${state.activeConv.id}/verify-pin`, {
          method: 'POST',
          json: { pin: $('msgUnlockPinInput').value.trim() },
        });
        state.unlockedConvs.add(state.activeConv.id);
        $('msgUnlockPinInput').value = '';
        $('msgLockOverlay').classList.add('hidden');
        await loadMessages();
      } catch (err) {
        notify(err.message);
      }
    });

    $('filePreviewCloseBtn')?.addEventListener('click', () => {
      $('filePreviewModal').classList.add('hidden');
      $('filePreviewBody').innerHTML = '';
    });
    $('incomingCallAcceptBtn')?.addEventListener('click', () => {
      if (!state.incomingCall) return;
      $('rtcJoinCode').value = state.incomingCall.roomCode;
      $('incomingCallModal').classList.add('hidden');
      document.querySelector('[data-tab="rtc"]')?.click();
      notify(`انضممت للمكالمة — كود: ${state.incomingCall.roomCode}`);
    });
    $('incomingCallDeclineBtn')?.addEventListener('click', () => {
      if (state.incomingCall && state.ws?.readyState === WebSocket.OPEN) {
        state.ws.send(JSON.stringify({
          type: 'call_decline',
          roomCode: state.incomingCall.roomCode,
          toUserId: state.incomingCall.caller?.id,
        }));
      }
      state.incomingCall = null;
      $('incomingCallModal').classList.add('hidden');
    });

    restoreSession();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
