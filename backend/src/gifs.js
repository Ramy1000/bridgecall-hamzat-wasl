'use strict';

/**
 * BridgeCall GIF & Animated Sticker Engine.
 *  - If KLIPY_API_KEY is configured (Tenor's official 2026 replacement), fetches live unlimited GIFs/stickers from api.klipy.com.
 *  - Else if GIPHY_API_KEY is configured, fetches live unlimited GIFs from api.giphy.com/v1.
 *  - Zero-key fallback: serves a curated library of animated SVG stickers/reaction GIFs searchable in Arabic & English
 *    so the GIF picker ALWAYS renders crisply out of the box.
 */

function makeAnimatedStickerSvg({ emoji, label, title, bg1, bg2, anim = 'bounce' }) {
  const safeLabel = String(label || title || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const kf = anim === 'spin'
    ? '@keyframes a{0%{transform:rotate(-8deg) scale(1)}50%{transform:rotate(8deg) scale(1.08)}100%{transform:rotate(-8deg) scale(1)}}'
    : anim === 'pulse'
      ? '@keyframes a{0%,100%{transform:scale(1)}50%{transform:scale(1.16)}}'
      : anim === 'wave'
        ? '@keyframes a{0%,100%{transform:translateY(0) rotate(-6deg)}50%{transform:translateY(-8px) rotate(6deg)}}'
        : '@keyframes a{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180" viewBox="0 0 240 180">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${bg1}"/>
      <stop offset="100%" stop-color="${bg2}"/>
    </linearGradient>
    <style>
      ${kf}
      .e{transform-origin:120px 78px;animation:a 1.4s ease-in-out infinite;font-size:66px;text-anchor:middle}
      .t{font-family:system-ui,-apple-system,sans-serif;font-weight:800;font-size:18px;fill:#fff;text-anchor:middle;letter-spacing:.3px}
    </style>
  </defs>
  <rect width="240" height="180" rx="22" fill="url(#g)"/>
  <circle cx="38" cy="34" r="24" fill="rgba(255,255,255,0.14)"/>
  <circle cx="212" cy="146" r="32" fill="rgba(255,255,255,0.12)"/>
  <text x="120" y="96" class="e">${emoji}</text>
  <text x="120" y="148" class="t">${safeLabel}</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const BUILTIN_STICKERS = [
  { id: 'stk_hello', title: 'أهلاً / Hello', tags: ['hello', 'hi', 'welcome', 'مرحبا', 'اهلا', 'سلام', 'هاي'], emoji: '👋', bg1: '#0a6c61', bg2: '#14b8a6', anim: 'wave' },
  { id: 'stk_love', title: 'حب / Love', tags: ['love', 'heart', 'حب', 'قلب', 'بحبك', 'احبك'], emoji: '❤️', bg1: '#be123c', bg2: '#fb7185', anim: 'pulse' },
  { id: 'stk_laugh', title: 'ضحك / Haha', tags: ['laugh', 'haha', 'funny', 'ضحك', 'هههه', 'مضحك', 'لول'], emoji: '😂', bg1: '#d97706', bg2: '#fbbf24', anim: 'bounce' },
  { id: 'stk_thanks', title: 'شكراً / Thanks', tags: ['thanks', 'thank you', 'شكرا', 'متشكر', 'تسلم'], emoji: '🙏', bg1: '#0f766e', bg2: '#2dd4bf', anim: 'pulse' },
  { id: 'stk_ok', title: 'تمام / OK', tags: ['ok', 'yes', 'great', 'تمام', 'حاضر', 'موافق', 'ايوه', 'ماشي'], emoji: '👌', bg1: '#047857', bg2: '#34d399', anim: 'spin' },
  { id: 'stk_clap', title: 'برافو / Bravo', tags: ['clap', 'bravo', 'congrats', 'برافو', 'مبروك', 'تصفيق', 'احسنت'], emoji: '👏', bg1: '#4338ca', bg2: '#818cf8', anim: 'wave' },
  { id: 'stk_fire', title: 'نار / Fire', tags: ['fire', 'lit', 'awesome', 'نار', 'جامد', 'عاش', 'رائع'], emoji: '🔥', bg1: '#c2410c', bg2: '#fb923c', anim: 'pulse' },
  { id: 'stk_party', title: 'احتفال / Party', tags: ['party', 'celebrate', 'مبروك', 'حفلة', 'احتفال', 'فرح'], emoji: '🎉', bg1: '#7e22ce', bg2: '#e879f9', anim: 'bounce' },
  { id: 'stk_think', title: 'أفكر / Hmm', tags: ['think', 'hmm', 'idea', 'تفكير', 'افكر', 'فكرة', 'همم'], emoji: '🤔', bg1: '#334155', bg2: '#64748b', anim: 'spin' },
  { id: 'stk_coffee', title: 'قهوة / Coffee', tags: ['coffee', 'morning', 'tea', 'قهوة', 'صباح', 'شاي'], emoji: '☕', bg1: '#78350f', bg2: '#d97706', anim: 'wave' },
  { id: 'stk_hug', title: 'حضن / Hug', tags: ['hug', 'warm', 'care', 'حضن', 'سلام', 'اطمئن'], emoji: '🤗', bg1: '#0369a1', bg2: '#38bdf8', anim: 'pulse' },
  { id: 'stk_wow', title: 'واو / Wow', tags: ['wow', 'shock', 'amazing', 'واو', 'مذهل', 'يا سلام'], emoji: '🤩', bg1: '#b45309', bg2: '#facc15', anim: 'pulse' },
  { id: 'stk_cool', title: 'رائق / Cool', tags: ['cool', 'chill', 'رائق', 'شياكة', 'كول'], emoji: '😎', bg1: '#1e3a8a', bg2: '#3b82f6', anim: 'spin' },
  { id: 'stk_sad', title: 'حزين / Sorry', tags: ['sad', 'sorry', 'حزين', 'اسف', 'زعلان', 'معلش'], emoji: '🥺', bg1: '#475569', bg2: '#94a3b8', anim: 'bounce' },
  { id: 'stk_rocket', title: 'انطلاق / Go!', tags: ['rocket', 'launch', 'fast', 'انطلاق', 'صاروخ', 'يلا'], emoji: '🚀', bg1: '#0f172a', bg2: '#0d9488', anim: 'bounce' },
  { id: 'stk_goodnight', title: 'تصبح على خير', tags: ['night', 'sleep', 'moon', 'ليل', 'نوم', 'تصبح'], emoji: '🌙', bg1: '#1e1b4b', bg2: '#6366f1', anim: 'wave' },
  { id: 'stk_call', title: 'كلمني / Call', tags: ['call', 'phone', 'ring', 'مكالمة', 'كلمني', 'تليفون'], emoji: '📞', bg1: '#065f46', bg2: '#10b981', anim: 'spin' },
  { id: 'stk_done', title: 'تم / Done', tags: ['done', 'check', 'تم', 'خلص', 'مؤكد'], emoji: '✅', bg1: '#15803d', bg2: '#4ade80', anim: 'pulse' },
  { id: 'stk_rose', title: 'وردة / Rose', tags: ['rose', 'flower', 'وردة', 'ورد', 'تحية'], emoji: '🌹', bg1: '#9f1239', bg2: '#f43f5e', anim: 'wave' },
  { id: 'stk_star', title: 'نجم / Star', tags: ['star', 'vip', 'best', 'نجم', 'افضل', 'بطل'], emoji: '⭐', bg1: '#a16207', bg2: '#fde047', anim: 'spin' },
  { id: 'stk_music', title: 'مزاج / Music', tags: ['music', 'song', 'vibe', 'موسيقى', 'اغنية', 'مزاج'], emoji: '🎧', bg1: '#5b21b6', bg2: '#a78bfa', anim: 'bounce' },
  { id: 'stk_pray', title: 'دعاء / Bless', tags: ['pray', 'dua', 'bless', 'دعاء', 'امين', 'ان شاء الله'], emoji: '🤲', bg1: '#064e3b', bg2: '#059669', anim: 'pulse' },
  { id: 'stk_peace', title: 'سلام / Peace', tags: ['peace', 'victory', 'سلام', 'نصر', 'تمام'], emoji: '✌️', bg1: '#0e7490', bg2: '#22d3ee', anim: 'wave' },
  { id: 'stk_sparkle', title: 'لمعان / Shine', tags: ['sparkle', 'magic', 'سحر', 'جميل', 'تحفة'], emoji: '✨', bg1: '#6d28d9', bg2: '#f472b6', anim: 'pulse' },
];

function serializeBuiltin(query = '', limit = 24) {
  const q = String(query || '').trim().toLowerCase();
  const filtered = q
    ? BUILTIN_STICKERS.filter((s) =>
        s.title.toLowerCase().includes(q) || s.tags.some((t) => t.toLowerCase().includes(q))
      )
    : BUILTIN_STICKERS;
  const list = filtered.slice(0, Math.min(48, Math.max(1, limit)));
  return list.map((s) => ({
    id: s.id,
    title: s.title,
    url: makeAnimatedStickerSvg(s),
    previewUrl: makeAnimatedStickerSvg(s),
    kind: 'sticker',
    provider: 'builtin-animated',
  }));
}

async function searchGifs({ query = '', limit = 24, pos = '' } = {}) {
  const klipyKey = process.env.KLIPY_API_KEY || '';
  const giphyKey = process.env.GIPHY_API_KEY || '';
  const safeLimit = Math.min(40, Math.max(1, Number(limit) || 24));
  const cleanQ = String(query || '').trim();

  if (klipyKey) {
    try {
      const endpoint = cleanQ
        ? `https://api.klipy.com/v2/search?q=${encodeURIComponent(cleanQ)}&key=${encodeURIComponent(klipyKey)}&limit=${safeLimit}${pos ? `&pos=${encodeURIComponent(pos)}` : ''}`
        : `https://api.klipy.com/v2/featured?key=${encodeURIComponent(klipyKey)}&limit=${safeLimit}${pos ? `&pos=${encodeURIComponent(pos)}` : ''}`;
      const res = await fetch(endpoint, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const data = await res.json();
        const items = (data.results || []).map((r) => {
          const mf = r.media_formats || {};
          const full = mf.gif?.url || mf.mediumgif?.url || mf.tinygif?.url || '';
          const preview = mf.tinygif?.url || mf.nanogif?.url || full;
          return full ? { id: String(r.id), title: r.content_description || 'GIF', url: full, previewUrl: preview, kind: 'gif', provider: 'klipy' } : null;
        }).filter(Boolean);
        if (items.length) return { provider: 'klipy', next: data.next || '', items };
      }
    } catch {}
  }

  if (giphyKey) {
    try {
      const offset = Number.parseInt(pos || '0', 10) || 0;
      const endpoint = cleanQ
        ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(giphyKey)}&q=${encodeURIComponent(cleanQ)}&limit=${safeLimit}&offset=${offset}&rating=pg-13`
        : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(giphyKey)}&limit=${safeLimit}&offset=${offset}&rating=pg-13`;
      const res = await fetch(endpoint, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const data = await res.json();
        const items = (data.data || []).map((g) => {
          const full = g.images?.fixed_height?.url || g.images?.original?.url || '';
          const preview = g.images?.fixed_height_small?.url || g.images?.fixed_width_small?.url || full;
          return full ? { id: String(g.id), title: g.title || 'GIF', url: full, previewUrl: preview, kind: 'gif', provider: 'giphy' } : null;
        }).filter(Boolean);
        if (items.length) return { provider: 'giphy', next: String(offset + items.length), items };
      }
    } catch {}
  }

  return {
    provider: 'builtin-animated',
    next: '',
    liveApiConfigured: false,
    items: serializeBuiltin(cleanQ, safeLimit),
  };
}

module.exports = { searchGifs, BUILTIN_STICKERS };
