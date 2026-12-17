(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const SHADOW = '#2f3640';
  const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji","Android Emoji","Segoe UI Symbol",sans-serif';
  const LINE_COLORS = ['#ff6b6b', '#4dabf7', '#51cf66', '#fcc419', '#cc5de8', '#ff922b', '#20c997', '#f06595', '#5c7cfa', '#94d82d'];
  const STORE_KEY = 'shadowMatch.v1';

  // ---------- ค่าที่บันทึกไว้ ----------
  const store = (() => {
    let data = {};
    try { data = JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (e) { data = {}; }
    return {
      get: (k, d) => (k in data ? data[k] : d),
      set: (k, v) => { data[k] = v; try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch (e) { /* ignore */ } },
    };
  })();

  const defaultPer = (Math.min(window.innerWidth, window.innerHeight) < 600) ? 5 : 10;
  const settings = {
    per: store.get('per', defaultPer),
    sound: store.get('sound', true),
    music: store.get('music', true),
  };
  const best = store.get('best', {});

  // ---------- สร้างรูปภาพ (ภาพสี + ภาพเงา) ----------
  const imgCache = new Map();

  function cropCanvas(src) {
    const ctx = src.getContext('2d');
    const { width: w, height: h } = src;
    const data = ctx.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1, colored = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const a = data[i + 3];
        if (a > 10) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (a > 120) {
            const r = data[i], g = data[i + 1], b = data[i + 2];
            if (Math.abs(r - g) > 28 || Math.abs(g - b) > 28 || Math.abs(r - b) > 28) colored++;
          }
        }
      }
    }
    if (maxX < 0) return null;
    // ถ้าแทบไม่มีสีเลย แสดงว่าเครื่องไม่รองรับ emoji นี้ (แสดงเป็นกล่องสี่เหลี่ยม)
    if (colored < 40) return null;
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    const size = Math.max(bw, bh);
    const pad = Math.round(size * 0.06);
    const out = document.createElement('canvas');
    out.width = out.height = size + pad * 2;
    out.getContext('2d').drawImage(src, minX, minY, bw, bh,
      pad + (size - bw) / 2, pad + (size - bh) / 2, bw, bh);
    return out;
  }

  function silhouette(canvas) {
    const c = document.createElement('canvas');
    c.width = canvas.width; c.height = canvas.height;
    const x = c.getContext('2d');
    x.drawImage(canvas, 0, 0);
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = SHADOW;
    x.fillRect(0, 0, c.width, c.height);
    return c;
  }

  function emojiImages(ch) {
    if (imgCache.has(ch)) return imgCache.get(ch);
    const S = 220;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.font = `150px ${EMOJI_FONT}`;
    x.fillText(ch, S / 2, S / 2 + 6);
    const cropped = cropCanvas(c);
    const res = cropped ? { color: cropped.toDataURL('image/png'), shadow: silhouette(cropped).toDataURL('image/png') } : null;
    imgCache.set(ch, res);
    return res;
  }

  function dinoSVG(key, shadow) {
    const parts = DINOS[key].map((p) => {
      if (shadow && p.ns) return '';
      const fill = shadow ? SHADOW : p.f;
      if (p.d) {
        const stroke = shadow ? SHADOW : '#2d3436';
        return `<path d="${p.d}" fill="${fill}" stroke="${stroke}" stroke-width="1.4" stroke-linejoin="round"/>`;
      }
      if (p.c) return `<circle cx="${p.c[0]}" cy="${p.c[1]}" r="${p.c[2]}" fill="${fill}"/>`;
      if (p.el) return `<ellipse cx="${p.el[0]}" cy="${p.el[1]}" rx="${p.el[2]}" ry="${p.el[3]}" fill="${fill}"/>`;
      return '';
    }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${parts}</svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  // คืนค่ารายการที่ใช้งานได้จริงบนเครื่องนี้ (สลับเป็นภาพสำรองเมื่อไม่รองรับ)
  // audio = ชื่อไฟล์เสียงพูดใน audio/ (เช่น fruits-0, fruits-7-alt)
  function resolveItem(item, idx, catId) {
    const audio = `${catId}-${idx}`;
    if (item.svg) {
      return { id: idx, name: item.n, audio, color: dinoSVG(item.svg, false), shadow: dinoSVG(item.svg, true) };
    }
    let imgs = emojiImages(item.e);
    let name = item.n;
    let clip = audio;
    if (!imgs && item.alt) {
      imgs = emojiImages(item.alt.e);
      name = item.alt.n;
      clip = audio + '-alt';
    }
    if (!imgs) {
      // สำรองสุดท้าย: ใช้ข้อความแทน
      return { id: idx, name: item.n, audio, color: null, shadow: null, text: item.e };
    }
    return { id: idx, name, audio: clip, color: imgs.color, shadow: imgs.shadow };
  }

  // ---------- เสียง ----------
  let audioCtx = null;
  function ac() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  function tone(freq, start, dur, type = 'sine', vol = 0.18) {
    const ctx = ac(); if (!ctx) return;
    const t = ctx.currentTime + start;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t); o.stop(t + dur + 0.05);
  }
  const sfx = {
    pick() { if (settings.sound) tone(660, 0, 0.08, 'triangle', 0.12); },
    good() { if (!settings.sound) return; tone(784, 0, 0.15, 'triangle'); tone(1047, 0.1, 0.25, 'triangle'); },
    bad() { if (!settings.sound) return; tone(220, 0, 0.18, 'square', 0.08); tone(180, 0.12, 0.25, 'square', 0.08); },
    win() { if (!settings.sound) return; [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.12, 0.3, 'triangle')); },
  };

  // ---------- เพลงประกอบ (แต่งเอง เล่นด้วย Web Audio แบบกล่องดนตรี) ----------
  const music = (() => {
    const BPM = 100;
    const BEAT = 60 / BPM;
    const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
    // ทำนอง [โน้ต MIDI, จังหวะ] — คอร์ด C | Am | F | G วนสองรอบ
    const MELODY = [
      [76, .5], [79, .5], [81, .5], [79, .5], [76, 1], [72, 1],
      [74, .5], [76, .5], [79, .5], [76, .5], [69, 2],
      [72, .5], [74, .5], [76, .5], [79, .5], [81, 1], [79, 1],
      [76, .5], [74, .5], [72, .5], [74, .5], [67, 2],
      [79, .5], [81, .5], [84, 1], [81, .5], [79, .5], [76, 1],
      [81, .5], [79, .5], [76, .5], [74, .5], [72, 1], [69, 1],
      [72, .5], [76, .5], [79, 1], [81, .5], [79, .5], [76, 1],
      [74, 1], [76, .5], [74, .5], [72, 2],
    ];
    // เบส: รากคอร์ดของแต่ละห้อง (4 จังหวะ)
    const BASS = [48, 45, 41, 43, 48, 45, 41, 43];
    const LOOP = BASS.length * 4;

    // รวมเป็นรายการโน้ตตามจังหวะ
    const events = [];
    let t = 0;
    MELODY.forEach(([n, d]) => { events.push({ at: t, n, d, kind: 'mel' }); t += d; });
    BASS.forEach((root, bar) => {
      events.push({ at: bar * 4, n: root, d: 1.6, kind: 'bass' });
      events.push({ at: bar * 4 + 2, n: root + 7, d: 1.6, kind: 'bass' });
      [1, 3].forEach((b) => events.push({ at: bar * 4 + b, n: root + 24, d: .5, kind: 'tick' }));
    });
    events.sort((a, b) => a.at - b.at);

    let gain = null, timer = 0, startAt = 0, idx = 0, loopNo = 0, playing = false;
    const VOL = 0.11;

    function note(ctx, ev, when) {
      const f = midi(ev.n);
      const g = ctx.createGain();
      g.connect(gain);
      const mk = (freq, type, vol, dur) => {
        const o = ctx.createOscillator();
        const og = ctx.createGain();
        o.type = type; o.frequency.value = freq;
        og.gain.setValueAtTime(0.0001, when);
        og.gain.exponentialRampToValueAtTime(vol, when + 0.008);
        og.gain.exponentialRampToValueAtTime(0.0001, when + dur);
        o.connect(og).connect(g);
        o.start(when); o.stop(when + dur + 0.05);
      };
      if (ev.kind === 'mel') {
        // เสียงกล่องดนตรี: เสียงหลัก + ฮาร์มอนิกใส ๆ
        const dur = Math.max(0.5, ev.d * BEAT * 1.6);
        mk(f, 'sine', 0.55, dur);
        mk(f * 2, 'sine', 0.12, dur * 0.5);
        mk(f * 3, 'sine', 0.05, dur * 0.3);
      } else if (ev.kind === 'bass') {
        mk(f, 'triangle', 0.35, ev.d * BEAT);
      } else {
        mk(f, 'sine', 0.12, 0.18);
      }
    }

    function tick() {
      const ctx = audioCtx;
      if (!ctx || !playing) return;
      const ahead = ctx.currentTime + 0.25;
      for (;;) {
        const ev = events[idx];
        const when = startAt + (loopNo * LOOP + ev.at) * BEAT;
        if (when > ahead) break;
        if (when >= ctx.currentTime - 0.05) note(ctx, ev, when);
        idx++;
        if (idx >= events.length) { idx = 0; loopNo++; }
      }
    }

    function start() {
      if (playing || !settings.music || document.hidden) return;
      const ctx = ac();
      if (!ctx) return;
      if (!gain) { gain = ctx.createGain(); gain.connect(ctx.destination); }
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(VOL, ctx.currentTime + 1.2);
      startAt = ctx.currentTime + 0.1; idx = 0; loopNo = 0;
      playing = true;
      timer = setInterval(tick, 60);
      tick();
      updateMusicBtns();
    }
    function stop() {
      if (!playing) return;
      playing = false;
      clearInterval(timer);
      if (gain && audioCtx) {
        const now = audioCtx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
      }
      updateMusicBtns();
    }
    // ลดเสียงเพลงลงชั่วคราว (ตอนพูดชื่อ / เสียงฉลอง)
    function duck(sec) {
      if (!gain || !audioCtx || !playing) return;
      const now = audioCtx.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), now);
      gain.gain.exponentialRampToValueAtTime(VOL * 0.3, now + 0.15);
      gain.gain.setValueAtTime(VOL * 0.3, now + sec);
      gain.gain.exponentialRampToValueAtTime(VOL, now + sec + 0.8);
    }
    return { start, stop, duck, get playing() { return playing; } };
  })();

  function updateMusicBtns() {
    ['#musicBtn', '#musicBtn2'].forEach((s) => {
      const b = $(s);
      b.classList.toggle('off', !settings.music);
      b.classList.toggle('playing', music.playing);
      b.setAttribute('aria-pressed', String(settings.music));
    });
  }

  // เบราว์เซอร์อนุญาตให้เล่นเสียงหลังผู้ใช้แตะ/คลิกครั้งแรกเท่านั้น
  const kick = () => { if (settings.music) music.start(); };
  document.addEventListener('pointerdown', kick, true);
  document.addEventListener('keydown', kick, true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) music.stop(); else if (settings.music && audioCtx) music.start();
  });

  // เลือกเสียงภาษาไทยที่ฟังนุ่ม อบอุ่น (เสียงผู้หญิง / เสียงธรรมชาติ มาก่อน)
  const SOFT_VOICES = ['premwadee', 'achara', 'narisa', 'kanya', 'google', 'female', 'natural', 'th-th-x'];
  const MALE_VOICES = ['niwat', 'pattara', 'male'];
  function voiceScore(v) {
    const n = (v.name + ' ' + (v.voiceURI || '')).toLowerCase();
    let s = 0;
    SOFT_VOICES.forEach((k, i) => { if (n.includes(k)) s += 20 - i; });
    if (MALE_VOICES.some((k) => n.includes(k) && !n.includes('female'))) s -= 50;
    if (/natural|online|premium|enhanced/.test(n)) s += 8;
    if (v.localService) s += 1;
    return s;
  }
  function thaiVoice() {
    const th = speechSynthesis.getVoices().filter((v) => v.lang && v.lang.toLowerCase().replace('_', '-').startsWith('th'));
    th.sort((a, b) => voiceScore(b) - voiceScore(a));
    return th[0] || null;
  }

  function speak(text, delay = 280) {
    if (!settings.sound || !('speechSynthesis' in window)) return;
    try {
      const voices = speechSynthesis.getVoices();
      const v = thaiVoice();
      if (voices.length && !v) return; // ไม่มีเสียงภาษาไทยในเครื่อง
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'th-TH';
      if (v) u.voice = v;
      // โทนน่ารัก อบอุ่น เสียงผู้หญิง พูดช้า ๆ ชัด ๆ
      // ถ้าเครื่องมีแต่เสียงผู้ชาย (เช่น Windows มีแค่ Pattara) จะดันเสียงให้สูงขึ้นมากให้ใกล้เสียงผู้หญิง
      const male = v && voiceScore(v) < 0;
      u.pitch = male ? 1.85 : 1.2;
      u.rate = male ? 0.72 : 0.7;
      u.volume = 0.95;
      // รอให้เสียงกระดิ่งจบก่อนค่อยพูด เสียงจะไม่ทับกัน
      music.duck(delay / 1000 + 0.6 + text.length * 0.16);
      setTimeout(() => { if (settings.sound) speechSynthesis.speak(u); }, delay);
    } catch (e) { /* ignore */ }
  }
  if ('speechSynthesis' in window) speechSynthesis.getVoices();

  // ---------- เสียงพูดที่อัดไว้ (เสียงผู้หญิง เหมือนกันทุกเครื่อง) ----------
  // ไฟล์อยู่ใน audio/<key>.mp3 ถ้าโหลดไม่ได้จะใช้เสียงพูดของเครื่องแทน
  const voice = (() => {
    const cache = new Map(); // key -> Promise<AudioBuffer|null>
    let current = null;

    function decode(ctx, data) {
      return new Promise((res, rej) => {
        const p = ctx.decodeAudioData(data, res, rej);
        if (p && p.then) p.then(res, rej);
      });
    }
    function load(key) {
      if (cache.has(key)) return cache.get(key);
      const ctx = ac();
      const p = !ctx ? Promise.resolve(null) : fetch(`audio/${key}.mp3`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
        .then((buf) => decode(ctx, buf))
        .catch(() => null);
      cache.set(key, p);
      return p;
    }
    function preload(keys) { keys.forEach(load); }

    function play(buffer, delay) {
      const ctx = ac();
      if (!ctx || !buffer) return false;
      if (current) { try { current.stop(); } catch (e) { /* ignore */ } }
      const src = ctx.createBufferSource();
      const g = ctx.createGain();
      g.gain.value = 1;
      src.buffer = buffer;
      src.connect(g).connect(ctx.destination);
      src.start(ctx.currentTime + delay / 1000);
      current = src;
      music.duck(delay / 1000 + buffer.duration + 0.2);
      return true;
    }
    return { load, preload, play };
  })();

  function say(key, text, delay = 280) {
    if (!settings.sound) return;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    const started = performance.now();
    const timeout = new Promise((res) => setTimeout(() => res(null), 1200));
    Promise.race([voice.load(key), timeout]).then((buf) => {
      if (!settings.sound) return;
      const left = Math.max(0, delay - (performance.now() - started));
      if (!voice.play(buf, left)) speak(text, left);
    });
  }

  // ---------- หน้าแรก ----------
  function renderHome() {
    const grid = $('#catGrid');
    grid.innerHTML = '';
    CATEGORIES.forEach((cat) => {
      const b = document.createElement('button');
      b.className = 'cat-card';
      b.style.setProperty('--c', cat.color);
      const stars = best[cat.id] || 0;
      const starHtml = stars ? [1, 2, 3].map((i) => `<span class="${i <= stars ? '' : 'off'}">★</span>`).join('') : '';
      b.innerHTML = `<span class="ic"></span><span class="nm">${cat.name}</span><span class="best">${starHtml}</span>`;
      const ic = b.querySelector('.ic');
      const imgs = cat.id === 'dino' ? null : emojiImages(cat.icon);
      if (cat.id === 'dino') ic.innerHTML = `<img alt="" src="${dinoSVG('trex', false)}">`;
      else if (imgs) ic.innerHTML = `<img alt="" src="${imgs.color}">`;
      else ic.textContent = cat.icon;
      b.addEventListener('click', () => { ac(); startGame(cat.id); });
      grid.appendChild(b);
    });
    updateSeg();
  }

  function updateSeg() {
    document.querySelectorAll('.seg button').forEach((btn) => {
      btn.setAttribute('aria-checked', String(Number(btn.dataset.per) === settings.per));
    });
  }
  document.querySelectorAll('.seg button').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.per = Number(btn.dataset.per);
      store.set('per', settings.per);
      updateSeg();
    });
  });

  function updateSoundBtns() {
    ['#soundBtn', '#soundBtn2'].forEach((s) => { $(s).textContent = settings.sound ? '🔊' : '🔇'; });
  }
  ['#soundBtn', '#soundBtn2'].forEach((s) => $(s).addEventListener('click', () => {
    settings.sound = !settings.sound;
    store.set('sound', settings.sound);
    updateSoundBtns();
    if (settings.sound) sfx.pick();
    else if ('speechSynthesis' in window) speechSynthesis.cancel();
  }));

  ['#musicBtn', '#musicBtn2'].forEach((s) => $(s).addEventListener('click', () => {
    settings.music = !settings.music;
    store.set('music', settings.music);
    if (settings.music) music.start(); else music.stop();
    updateMusicBtns();
  }));

  // ---------- เกม ----------
  const game = {
    cat: null, items: [], pages: [], page: 0,
    ok: 0, bad: 0, matched: new Set(), selected: null, lines: [], busy: false,
  };

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function derange(arr) {
    if (arr.length < 2) return arr.slice();
    let best = null;
    for (let t = 0; t < 30; t++) {
      const s = shuffle(arr);
      const same = s.filter((v, i) => v === arr[i]).length;
      if (!best || same < best.same) best = { s, same };
      if (same === 0) break;
    }
    return best.s;
  }

  function startGame(catId) {
    const cat = CATEGORIES.find((c) => c.id === catId);
    game.cat = cat;
    game.items = cat.items.map((it, i) => resolveItem(it, i, cat.id));
    voice.preload(game.items.map((it) => it.audio).concat(['praise-1', 'praise-2', 'praise-3']));
    const order = shuffle(game.items.map((it) => it.id));
    game.pages = [];
    for (let i = 0; i < order.length; i += settings.per) game.pages.push(order.slice(i, i + settings.per));
    game.page = 0; game.ok = 0; game.bad = 0;
    document.documentElement.style.setProperty('--cat', cat.color);
    $('#gameName').textContent = cat.name;
    const icImgs = cat.id === 'dino' ? null : emojiImages(cat.icon);
    $('#gameIcon').innerHTML = cat.id === 'dino'
      ? `<img alt="" style="height:1.2em;vertical-align:middle" src="${dinoSVG('trex', false)}">`
      : (icImgs ? `<img alt="" style="height:1.2em;vertical-align:middle" src="${icImgs.color}">` : cat.icon);
    $('#statTotal').textContent = game.items.length;
    $('#home').classList.add('hidden');
    $('#game').classList.remove('hidden');
    $('#overlay').classList.add('hidden');
    renderPage();
  }

  function goHome() {
    $('#game').classList.add('hidden');
    $('#overlay').classList.add('hidden');
    $('#home').classList.remove('hidden');
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    renderHome();
    window.scrollTo(0, 0);
  }

  function picHtml(it, side) {
    if (!it.color) {
      const txt = side === 'left' ? it.text : '❓';
      return `<div class="pic" style="display:grid;place-items:center;font-size:40px">${txt}</div>`;
    }
    if (side === 'left') return `<div class="pic"><img alt="${it.name}" src="${it.color}" draggable="false"></div>`;
    return `<div class="pic"><img class="shadow-img" alt="ภาพเงา" src="${it.shadow}" draggable="false"><img class="reveal" alt="" src="${it.color}" draggable="false"></div>`;
  }

  function makeCard(it, side) {
    const b = document.createElement('button');
    b.className = 'card';
    b.dataset.id = it.id;
    b.dataset.side = side;
    b.setAttribute('aria-label', side === 'left' ? it.name : 'ภาพเงา');
    b.innerHTML = `${picHtml(it, side)}<span class="label">${it.name}</span><span class="dot"></span>`;
    return b;
  }

  function renderPage() {
    const ids = game.pages[game.page];
    const n = ids.length;
    game.matched = new Set();
    game.selected = null;
    game.lines = [];
    game.busy = false;
    const board = $('#board');
    board.style.setProperty('--n', n);
    applyLayout();
    const left = $('#colLeft'), right = $('#colRight');
    left.innerHTML = ''; right.innerHTML = '';
    const items = ids.map((id) => game.items[id]);
    items.forEach((it) => left.appendChild(makeCard(it, 'left')));
    const rightIds = derange(ids);
    rightIds.forEach((id) => right.appendChild(makeCard(game.items[id], 'right')));
    $('#lines').innerHTML = '';
    $('#pageInfo').textContent = game.pages.length > 1 ? `หน้า ${game.page + 1} / ${game.pages.length}` : '';
    $('#boardWrap').scrollTop = 0;
    updateStats();
  }

  function updateStats() {
    $('#statOk').textContent = game.ok;
    $('#statBad').textContent = game.bad;
  }

  // ---------- เส้น ----------
  function dotPoint(card) {
    const dot = card.querySelector('.dot');
    const r = dot.getBoundingClientRect();
    const br = $('#board').getBoundingClientRect();
    return { x: r.left + r.width / 2 - br.left, y: r.top + r.height / 2 - br.top };
  }
  function boardPoint(clientX, clientY) {
    const br = $('#board').getBoundingClientRect();
    return { x: clientX - br.left, y: clientY - br.top };
  }
  function svgLine(p1, p2, cls, color) {
    const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l.setAttribute('x1', p1.x); l.setAttribute('y1', p1.y);
    l.setAttribute('x2', p2.x); l.setAttribute('y2', p2.y);
    if (cls) l.setAttribute('class', cls);
    if (color) l.setAttribute('stroke', color);
    $('#lines').appendChild(l);
    return l;
  }
  function cardOf(side, id) {
    return document.querySelector(`.col.${side} .card[data-id="${id}"]`);
  }
  function redrawLines() {
    const svg = $('#lines');
    svg.querySelectorAll('line.good').forEach((l) => l.remove());
    game.lines.forEach(({ id, color }) => {
      const a = cardOf('left', id), b = cardOf('right', id);
      if (a && b) svgLine(dotPoint(a), dotPoint(b), 'good', color);
    });
  }
  function applyLayout() {
    const horiz = window.innerWidth > window.innerHeight * 1.15 && window.innerWidth >= 560;
    $('#board').classList.toggle('horiz', horiz);
  }
  let raf = 0;
  const scheduleRedraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { applyLayout(); redrawLines(); }); };
  window.addEventListener('resize', scheduleRedraw);
  window.addEventListener('orientationchange', () => setTimeout(redrawLines, 300));
  if ('ResizeObserver' in window) new ResizeObserver(scheduleRedraw).observe($('#board'));

  // ---------- การเลือก / จับคู่ ----------
  function select(card) {
    if (game.selected) game.selected.classList.remove('selected');
    game.selected = card;
    if (card) { card.classList.add('selected'); sfx.pick(); }
  }

  function tryMatch(a, b) {
    const left = a.dataset.side === 'left' ? a : b;
    const right = a.dataset.side === 'left' ? b : a;
    select(null);
    if (left.dataset.id === right.dataset.id) {
      const id = Number(left.dataset.id);
      game.matched.add(id);
      left.classList.add('matched'); right.classList.add('matched');
      const color = LINE_COLORS[game.ok % LINE_COLORS.length];
      game.ok++;
      game.lines.push({ id, color });
      svgLine(dotPoint(left), dotPoint(right), 'good', color);
      sfx.good();
      say(game.items[id].audio, game.items[id].name);
      updateStats();
      if (game.matched.size === game.pages[game.page].length) pageDone();
    } else {
      game.bad++;
      updateStats();
      sfx.bad();
      const l = svgLine(dotPoint(left), dotPoint(right), 'wrong-line');
      setTimeout(() => l.remove(), 750);
      [left, right].forEach((c) => {
        c.classList.remove('wrong'); void c.offsetWidth; c.classList.add('wrong');
        setTimeout(() => c.classList.remove('wrong'), 500);
      });
      if (navigator.vibrate) { try { navigator.vibrate(120); } catch (e) { /* ignore */ } }
    }
  }

  function pageDone() {
    game.busy = true;
    if (game.page < game.pages.length - 1) {
      setTimeout(() => {
        showToast('เยี่ยมมาก! 🎉<br><small style="font-size:.6em;font-weight:400">ไปหน้าต่อไปกันเลย</small>');
        setTimeout(() => { game.page++; renderPage(); }, 1300);
      }, 700);
    } else {
      setTimeout(finish, 800);
    }
  }

  function showToast(html) {
    const t = $('#toast');
    t.innerHTML = html;
    t.classList.remove('hidden');
    setTimeout(() => t.classList.add('hidden'), 1200);
  }

  function starsFor(bad) {
    if (bad <= 1) return 3;
    if (bad <= 4) return 2;
    return 1;
  }

  function finish() {
    const stars = starsFor(game.bad);
    const id = game.cat.id;
    if (!best[id] || stars > best[id]) { best[id] = stars; store.set('best', best); }
    const titles = { 3: 'สุดยอดไปเลย!', 2: 'เก่งมาก!', 1: 'ทำได้ดี!' };
    $('#winTitle').textContent = titles[stars];
    $('#winStars').innerHTML = [1, 2, 3].map((i) =>
      `<span class="${i <= stars ? '' : 'off'}" style="animation-delay:${i * 0.15}s">⭐</span>`).join('');
    $('#winText').textContent = game.bad === 0
      ? `จับคู่${game.cat.name}ครบ ${game.items.length} คู่ โดยไม่ผิดเลย!`
      : `จับคู่${game.cat.name}ครบ ${game.items.length} คู่ (ผิด ${game.bad} ครั้ง)`;
    $('#overlay').classList.remove('hidden');
    sfx.win();
    say(`praise-${stars}`, { 3: 'เก่งที่สุดเลยจ้า', 2: 'เก่งมากเลยจ้า', 1: 'ทำได้ดีมากจ้า เก่งขึ้นอีกนิดนะ' }[stars], 900);
    confetti();
    $('#againBtn').focus({ preventScroll: true });
  }

  function confetti() {
    const box = $('#confetti');
    box.innerHTML = '';
    const colors = LINE_COLORS;
    for (let i = 0; i < 90; i++) {
      const p = document.createElement('i');
      p.style.left = Math.random() * 100 + 'vw';
      p.style.background = colors[i % colors.length];
      p.style.animationDuration = 2 + Math.random() * 2.5 + 's';
      p.style.animationDelay = Math.random() * 0.8 + 's';
      p.style.transform = `rotate(${Math.random() * 360}deg)`;
      box.appendChild(p);
    }
    setTimeout(() => { box.innerHTML = ''; }, 5500);
  }

  // ---------- ตัวชี้ (เมาส์ / นิ้ว / ปากกา) ----------
  let drag = null;
  const board = $('#board');

  function cardAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const c = el && el.closest ? el.closest('.card') : null;
    return c && board.contains(c) ? c : null;
  }
  function clearHover() {
    board.querySelectorAll('.hover-target').forEach((c) => c.classList.remove('hover-target'));
  }

  board.addEventListener('pointerdown', (e) => {
    const card = e.target.closest('.card');
    if (!card || game.busy || card.classList.contains('matched')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    ac();
    drag = { card, id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, line: null };
    try { card.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  });

  board.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.moved && Math.hypot(dx, dy) > 10) {
      drag.moved = true;
      if (game.selected !== drag.card) select(drag.card);
      drag.line = svgLine(dotPoint(drag.card), boardPoint(e.clientX, e.clientY), 'temp');
    }
    if (drag.moved) {
      const p = boardPoint(e.clientX, e.clientY);
      drag.line.setAttribute('x2', p.x); drag.line.setAttribute('y2', p.y);
      clearHover();
      const over = cardAt(e.clientX, e.clientY);
      if (over && over.dataset.side !== drag.card.dataset.side && !over.classList.contains('matched')) {
        over.classList.add('hover-target');
      }
      autoScroll(e.clientY);
    }
  });

  function endPointer(e, cancelled) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    stopAutoScroll();
    clearHover();
    if (d.line) d.line.remove();
    if (cancelled) { if (d.moved) select(null); return; }
    const target = cardAt(e.clientX, e.clientY);
    if (d.moved) {
      if (target && target.dataset.side !== d.card.dataset.side && !target.classList.contains('matched')) {
        tryMatch(d.card, target);
      } else {
        select(null);
      }
      return;
    }
    // แตะ (ไม่ได้ลาก)
    tapCard(d.card);
  }

  function tapCard(card) {
    if (game.busy || card.classList.contains('matched')) return;
    const sel = game.selected;
    if (sel === card) { select(null); return; }
    if (sel && sel.dataset.side !== card.dataset.side) { tryMatch(sel, card); return; }
    select(card);
  }

  board.addEventListener('pointerup', (e) => endPointer(e, false));
  board.addEventListener('pointercancel', (e) => endPointer(e, true));

  // คีย์บอร์ด (Enter / Space)
  board.addEventListener('click', (e) => {
    if (e.detail !== 0) return; // คลิกจากเมาส์/นิ้วจัดการแล้วด้วย pointer events
    const card = e.target.closest('.card');
    if (card) { ac(); tapCard(card); }
  });

  // เลื่อนจออัตโนมัติขณะลากใกล้ขอบ (กรณีบอร์ดยาวกว่าหน้าจอ)
  let scrollTimer = 0;
  function autoScroll(y) {
    const wrap = $('#boardWrap');
    const r = wrap.getBoundingClientRect();
    const edge = 50;
    let v = 0;
    if (y < r.top + edge) v = -8; else if (y > r.bottom - edge) v = 8;
    stopAutoScroll();
    if (v && wrap.scrollHeight > wrap.clientHeight) {
      scrollTimer = setInterval(() => { wrap.scrollTop += v; }, 16);
    }
  }
  function stopAutoScroll() { clearInterval(scrollTimer); scrollTimer = 0; }

  // ---------- ปุ่มต่าง ๆ ----------
  $('#backBtn').addEventListener('click', goHome);
  $('#homeBtn').addEventListener('click', goHome);
  $('#againBtn').addEventListener('click', () => startGame(game.cat.id));
  $('#nextCatBtn').addEventListener('click', () => {
    const i = CATEGORIES.findIndex((c) => c.id === game.cat.id);
    startGame(CATEGORIES[(i + 1) % CATEGORIES.length].id);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (game.selected) select(null);
      else if (!$('#game').classList.contains('hidden')) goHome();
    }
  });

  updateSoundBtns();
  updateMusicBtns();
  renderHome();
})();
