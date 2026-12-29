'use strict';

/**
 * BridgeCall — Rich Emoji & GIF/Animated Sticker Picker
 *  - 350+ categorized emojis with Recent history (localStorage) + Arabic/English search
 *  - Live GIF/Sticker search via /api/gifs (KLIPY / GIPHY + 24 built-in animated stickers!)
 *  - Custom GIF URL paste support
 */
(function () {
  const RECENT_KEY = 'bridgecall_recent_emojis';

  const EMOJI_CATS = [
    {
      id: 'recent', icon: '🕘', label: 'الأخيرة',
      items: [],
    },
    {
      id: 'smileys', icon: '😀', label: 'وجوه ومشاعر',
      keywords: 'smile happy laugh love cry angry sad wink cool kiss face ضحك حب حزن ابتسامة وجه زعل بوسة',
      items: [
        '😀','😃','😄','😁','😆','😅','🤣','😂','🙂','🙃','😉','😊','😇','🥰','😍','🤩','😘','😗','☺️','😚','😙','🥲',
        '😋','😛','😜','🤪','😝','🤑','🤗','🤭','🤫','🤔','🫡','🤐','🤨','😐','😑','😶','🫥','😏','😒','🙄','😬','😮‍💨',
        '🤥','😌','😔','😪','🤤','😴','😷','🤒','🤕','🤢','🤮','🤧','🥵','🥶','🥴','😵','😵‍💫','🤯','🤠','🥳','🥸','😎',
        '🤓','🧐','😕','🫤','😟','🙁','☹️','😮','😯','😲','😳','🥺','🥹','😦','😧','😨','😰','😥','😢','😭','😱','😖',
        '😣','😞','😓','😩','😫','🥱','😤','😡','😠','🤬','😈','👿','💀','💩','🤡','👻','👽','🤖','😺','😸','😹','😻',
      ],
    },
    {
      id: 'gestures', icon: '👍', label: 'أيدي وإيماءات',
      keywords: 'hand ok yes thanks clap pray wave love peace thumb ايد تمام شكرا برافو سلام دعاء',
      items: [
        '👋','🤚','🖐️','✋','🖖','🫱','🫲','🫳','🫴','👌','🤌','🤏','✌️','🤞','🫰','🤟','🤘','🤙','👈','👉','👆','👇',
        '☝️','🫵','👍','👎','✊','👊','🤛','🤜','👏','🙌','🫶','👐','🤲','🤝','🙏','✍️','💅','🤳','💪','🦾','🫂','👀',
        '👁️','👅','👄','🫦','🧠','👂','👃','👣',
      ],
    },
    {
      id: 'hearts', icon: '❤️', label: 'قلوب',
      keywords: 'heart love romance red pink blue gold fire star قلب حب وردة نار نجمة',
      items: [
        '❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','❤️‍🔥','❤️‍🩹','❣️','💕','💞','💓','💗','💖','💘','💝','💟','♥️',
        '💋','💌','💐','🌹','🥀','🌺','🌸','🌼','🌻','🌷','🪷','💎','✨','⭐','🌟','💫','🔥','⚡','🌈','☀️','🌙','⭐',
      ],
    },
    {
      id: 'party', icon: '🎉', label: 'احتفال ونشاط',
      keywords: 'party game music sport win trophy medal gift فرح احتفال هدية رياضة كورة موسيقى',
      items: [
        '🎉','🎊','🎈','🎁','🎀','🎂','🍰','🧁','🥂','🍾','🥳','🎵','🎶','🎧','🎤','🎸','🎹','🥁','🎬','🎮','🕹️','🎲',
        '⚽','🏀','🏈','⚾','🎾','🏐','🏓','🏆','🥇','🥈','🥉','🏅','🎯','🚀','✈️','🛸','⛵','🏖️','🏕️','🎆','🎇','🪔',
      ],
    },
    {
      id: 'food', icon: '☕', label: 'طعام ومشروبات',
      keywords: 'food coffee tea pizza burger cake fruit juice اكل قهوة شاي بيتزا عصير فاكهة',
      items: [
        '☕','🍵','🧋','🥤','🧃','🥛','🍯','🍩','🍪','🍫','🍬','🍭','🍰','🎂','🧁','🥐','🥖','🍞','🥞','🧇','🍳','🍕',
        '🍔','🍟','🌭','🥪','🌮','🌯','🥙','FAL','🍜','🍝','🍣','🍱','🍚','🍛','🥗','🍿','🍎','🍊','🍋','🍌','🍉','🍇',
        '🍓','🫐','🍑','🥭','🍍','🥝','🥑','🍅',
      ].filter((x) => x !== 'FAL'),
    },
    {
      id: 'work', icon: '💼', label: 'عمل وتقنية',
      keywords: 'work phone laptop book money check lock key شغل موبايل كمبيوتر فلوس كتاب مفتاح',
      items: [
        '💼','📱','💻','🖥️','⌨️','🖱️','📞','☎️','📧','📩','📨','📎','📁','📂','📄','📝','📌','📍','📅','📆','⏰','⏱️',
        '🔒','🔓','🔑','🛡️','⚙️','🔧','🔨','💰','💵','💳','📈','📉','📊','💡','🔦','📚','📖','🎓','🏠','🏢','🏥','🚗',
      ],
    },
    {
      id: 'flags', icon: '🇪🇬', label: 'أعلام ورموز',
      keywords: 'flag egypt saudi uae usa japan france germany turkey uk علم مصر السعودية الامارات امريكا اليابان فرنسا المانيا',
      items: [
        '🇪🇬','🇸🇦','🇦🇪','🇯🇴','🇰🇼','🇶🇦','🇧🇭','🇴🇲','🇲🇦','🇩🇿','🇹🇳','🇱🇧','🇮🇶','🇵🇸','🇸🇩','🇾🇪','🇸🇾','🇱🇾',
        '🇺🇸','🇬🇧','🇫🇷','🇩🇪','🇯🇵','🇰🇷','🇨🇳','🇹🇷','🇮🇹','🇪🇸','🇧🇷','🇵🇹','🇷🇺','🇮🇳','🇮🇩','🇨🇦','🇦🇺','🇳🇱',
        '✅','☑️','❌','⭕','❗','❓','‼️','⁉️','💯','🆕','🆓','🔝','🔜','♻️','➕','➖','➡️','⬅️','⬆️','⬇️','🔄','☑️',
      ],
    },
  ];

  let activeTab = 'emoji'; // 'emoji' | 'gif'
  let activeCat = 'smileys';
  let gifDebounce = null;
  let onPickEmoji = null;
  let onPickGif = null;

  function loadRecent() {
    try {
      const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(arr) ? arr.slice(0, 24) : [];
    } catch {
      return [];
    }
  }

  function saveRecent(emoji) {
    const list = [emoji, ...loadRecent().filter((e) => e !== emoji)].slice(0, 24);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch {}
  }

  function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function renderEmojiGrid(container, query = '') {
    const q = query.trim().toLowerCase();
    let list = [];
    if (q) {
      for (const c of EMOJI_CATS) {
        if (c.id === 'recent') continue;
        if (c.label.toLowerCase().includes(q) || (c.keywords || '').toLowerCase().includes(q)) {
          list.push(...c.items);
        }
      }
      if (!list.length) {
        list = EMOJI_CATS.slice(1).flatMap((c) => c.items);
      }
    } else if (activeCat === 'recent') {
      list = loadRecent();
      if (!list.length) list = EMOJI_CATS[1].items.slice(0, 24);
    } else {
      const cat = EMOJI_CATS.find((c) => c.id === activeCat) || EMOJI_CATS[1];
      list = cat.items;
    }
    container.innerHTML = list.map((em) => `<button type="button" class="eg-emoji-btn" data-em="${esc(em)}">${em}</button>`).join('');
    container.querySelectorAll('.eg-emoji-btn').forEach((b) => {
      b.addEventListener('click', () => {
        saveRecent(b.dataset.em);
        if (onPickEmoji) onPickEmoji(b.dataset.em);
      });
    });
  }

  async function loadGifs(container, query = '') {
    container.innerHTML = '<div class="eg-status">جاري تحميل الملصقات والـ GIF...</div>';
    try {
      const res = await fetch(`/api/gifs?q=${encodeURIComponent(query)}&limit=24`);
      const data = await res.json();
      const items = data.items || [];
      if (!items.length) {
        container.innerHTML = '<div class="eg-status">لا توجد نتائج مطابقة — جرّب كلمة أخرى أو الصق رابط GIF مباشر بالأسفل.</div>';
        return;
      }
      const badgeText = data.provider === 'klipy'
        ? 'KLIPY Live · بلا حدود'
        : data.provider === 'giphy'
          ? 'GIPHY Live · بلا حدود'
          : 'ملصقات متحركة مدمجة (أضف KLIPY_API_KEY لبحث ملايين GIF)';
      container.innerHTML = `
        <div class="eg-provider-note">${esc(badgeText)}</div>
        <div class="eg-gif-grid">
          ${items.map((g) => `
            <button type="button" class="eg-gif-btn" data-gif-url="${esc(g.url)}" data-gif-title="${esc(g.title)}" title="${esc(g.title)}">
              <img src="${esc(g.previewUrl || g.url)}" alt="${esc(g.title)}" loading="lazy" />
            </button>
          `).join('')}
        </div>
      `;
      container.querySelectorAll('.eg-gif-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (onPickGif) onPickGif({ url: btn.dataset.gifUrl, title: btn.dataset.gifTitle });
        });
      });
    } catch {
      container.innerHTML = '<div class="eg-status">تعذر تحميل الـ GIF حالياً.</div>';
    }
  }

  function ensurePickerDom() {
    let picker = document.getElementById('msgEmojiGifPicker');
    if (picker) return picker;
    picker = document.createElement('div');
    picker.id = 'msgEmojiGifPicker';
    picker.className = 'eg-picker hidden';
    picker.innerHTML = `
      <div class="eg-top">
        <div class="eg-tabs">
          <button type="button" class="eg-tab active" data-eg-tab="emoji">😀 الإيموجي</button>
          <button type="button" class="eg-tab" data-eg-tab="gif">🎬 GIF / ملصقات</button>
        </div>
        <button type="button" class="mini-btn" id="egCloseBtn">✕</button>
      </div>
      <div class="eg-search-wrap">
        <input type="search" id="egSearchInput" placeholder="ابحث عن إيموجي أو GIF (مثال: ضحك، حب، hello)..." />
      </div>
      <div class="eg-cats" id="egCatsRow">
        ${EMOJI_CATS.map((c) => `<button type="button" class="eg-cat-btn ${c.id === activeCat ? 'active' : ''}" data-eg-cat="${c.id}" title="${c.label}">${c.icon}</button>`).join('')}
      </div>
      <div class="eg-body" id="egBody"></div>
      <div class="eg-url-bar hidden" id="egGifUrlBar">
        <input type="url" id="egGifUrlInput" dir="ltr" placeholder="أو الصق رابط أي GIF (https://...gif)" />
        <button type="button" class="btn btn-primary btn-sm" id="egSendUrlGifBtn">إرسال</button>
      </div>
    `;
    const composer = document.querySelector('.msg-composer');
    if (composer) composer.parentNode.insertBefore(picker, composer);

    const body = picker.querySelector('#egBody');
    const catsRow = picker.querySelector('#egCatsRow');
    const urlBar = picker.querySelector('#egGifUrlBar');
    const searchInput = picker.querySelector('#egSearchInput');

    const refresh = () => {
      picker.querySelectorAll('.eg-tab').forEach((t) => t.classList.toggle('active', t.dataset.egTab === activeTab));
      catsRow.classList.toggle('hidden', activeTab !== 'emoji');
      urlBar.classList.toggle('hidden', activeTab !== 'gif');
      body.classList.toggle('eg-emoji-grid', activeTab === 'emoji');
      body.classList.toggle('eg-gif-wrap', activeTab === 'gif');
      if (activeTab === 'emoji') {
        renderEmojiGrid(body, searchInput.value);
      } else {
        loadGifs(body, searchInput.value);
      }
    };

    picker.querySelector('#egCloseBtn').addEventListener('click', () => picker.classList.add('hidden'));
    picker.querySelectorAll('.eg-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.egTab;
        searchInput.value = '';
        refresh();
      });
    });
    picker.querySelectorAll('.eg-cat-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeCat = btn.dataset.egCat;
        picker.querySelectorAll('.eg-cat-btn').forEach((x) => x.classList.toggle('active', x === btn));
        renderEmojiGrid(body, '');
      });
    });
    searchInput.addEventListener('input', () => {
      if (activeTab === 'emoji') {
        renderEmojiGrid(body, searchInput.value);
      } else {
        clearTimeout(gifDebounce);
        gifDebounce = setTimeout(() => loadGifs(body, searchInput.value), 260);
      }
    });
    picker.querySelector('#egSendUrlGifBtn').addEventListener('click', () => {
      const url = picker.querySelector('#egGifUrlInput').value.trim();
      if (!url.startsWith('https://')) return;
      picker.querySelector('#egGifUrlInput').value = '';
      if (onPickGif) onPickGif({ url, title: 'Custom GIF' });
    });

    picker._refresh = refresh;
    return picker;
  }

  window.BridgeEmojiGif = {
    configure({ onEmoji, onGif }) {
      onPickEmoji = onEmoji;
      onPickGif = onGif;
    },
    toggle(tab) {
      const picker = ensurePickerDom();
      const willOpen = picker.classList.contains('hidden') || (tab && tab !== activeTab);
      if (tab) activeTab = tab;
      picker.classList.toggle('hidden', !willOpen);
      if (willOpen) picker._refresh();
    },
    close() {
      const picker = document.getElementById('msgEmojiGifPicker');
      if (picker) picker.classList.add('hidden');
    },
  };
})();
