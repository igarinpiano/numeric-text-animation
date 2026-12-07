/**
 * NumericText.js
 * SwiftUI-style per-character slide animation for the web.
 * https://github.com/igarinpiano/numeric-text-animation
 * Apache License 2.0
 */

// ── CSS (injected once) ───────────────────────────────────────────────────────
// Only structural rules live here now. Every moving part — the vertical slide,
// the motion blur and the opacity cross-fade — is driven through the Web
// Animations API so each running animation can be read, retargeted and
// cancelled mid-flight. That is what lets a value change *during* an animation
// continue smoothly instead of snapping.

const STYLE_ID = '__nt_style__';

function injectStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = `
.nt-slot{display:inline-block;position:relative;height:1em;line-height:1;will-change:transform,width}
.nt-face{display:block;height:1em;line-height:1em;white-space:pre;text-align:center;will-change:transform,opacity,filter}
.nt-out{position:absolute;left:0;right:0;top:0;pointer-events:none}
.nt-strut{visibility:hidden}
[data-nt-clip=hard]>.nt-slot{overflow:hidden}
[data-nt-clip=soft]>.nt-slot{-webkit-mask:linear-gradient(transparent,#000 .2em,#000 calc(100% - .2em),transparent) 0 -.45em/100% calc(100% + .9em) no-repeat no-clip;mask:linear-gradient(transparent,#000 .2em,#000 calc(100% - .2em),transparent) 0 -.45em/100% calc(100% + .9em) no-repeat no-clip}
.nt-ghost{pointer-events:none}`;
  document.head.appendChild(s);
}

// ── WAAPI keyframe builders ────────────────────────────────────────────────────

// How far a glyph travels, in em: a full line when the slot clips ('hard',
// 'soft'), about half of one when nothing clips ('none'), where the glyphs only
// shift a little while they cross-fade, as in SwiftUI.
const TRAVEL = { hard: 1, soft: 1, none: 0.55 };

// Each glyph is a layer of its own: the one coming in and the one going out move
// together, as one reel would, but independently, so either can be redirected
// from wherever it is. `dir` is +1 when the new glyph comes up from below (the
// value grew) and -1 when it comes down from above; `t` is the travel in em.
// The spring overshoots and settles (offsets as fractions of the travel).
const SPRING = [
  { at: 0,    k: 0,     easing: 'cubic-bezier(.4,0,.55,.9)' },
  { at: 0.62, k: -1.06, easing: 'cubic-bezier(.3,0,.7,1)' },
  { at: 0.78, k: -0.96, easing: 'cubic-bezier(.3,0,.7,1)' },
  { at: 0.91, k: -1.01, easing: 'ease-out' },
  { at: 1,    k: -1 },
];
const ty = em => `translateY(${+em.toFixed(4)}em)`;
function springFrames(dir, t, from) { // from: 1 for the glyph coming in, 0 for the one going out
  return SPRING.map(({ at, k, easing }) => ({ offset: at, transform: ty(dir * t * (from + k)), ...(easing ? { easing } : {}) }));
}

// A short blur pulse that peaks while the glyph is moving fastest and clears
// before it settles — SwiftUI's `numericText` uses the same trick.
function blurFrames(peakPx) {
  return [
    { filter: 'blur(0px)',         offset: 0 },
    { filter: `blur(${peakPx}px)`, offset: 0.3 },
    { filter: 'blur(0px)',         offset: 0.62 },
    { filter: 'blur(0px)',         offset: 1 },
  ];
}

// ── Parsing helpers ───────────────────────────────────────────────────────────

/**
 * Parse a formatted number string into keyed character tokens.
 * Keys are stable across values so we can diff old vs new.
 * e.g. "1,234.56" → [{key:"d3",ch:"1"},{key:"sp4",ch:","}, ...]
 */
function parseNumeric(s) {
  // A leading minus sign gets a key of its own, so it never slides into a
  // digit when the number of digits changes (-5 → -15).
  const tokens = [];
  if (s[0] === '-') {
    tokens.push({ key: 'sg', ch: '-' });
    s = s.slice(1);
  }
  const dotIdx = s.indexOf('.');
  const intPart = dotIdx >= 0 ? s.slice(0, dotIdx) : s;
  const decPart = dotIdx >= 0 ? s.slice(dotIdx + 1) : '';
  let place = intPart.replace(/,/g, '').length - 1;
  for (const ch of intPart) {
    if (ch === ',') {
      tokens.push({ key: `sp${place + 1}`, ch: ',' });
    } else {
      tokens.push({ key: `d${place}`, ch });
      place--;
    }
  }
  if (dotIdx >= 0) {
    tokens.push({ key: 'dt', ch: '.' });
    [...decPart].forEach((ch, i) => tokens.push({ key: `df${i + 1}`, ch }));
  }
  return tokens;
}

/**
 * Parse a formatted duration ("1:02:03", "9:59", "-0:05") into keyed tokens.
 * Keys count from the right — seconds, then minutes, then hours — so "10:00"
 * → "9:59" lines up the same places even though the string got shorter.
 */
function parseTime(s) {
  const tokens = [];
  if (s[0] === '-') {
    tokens.push({ key: 'sg', ch: '-' });
    s = s.slice(1);
  }
  const groups = s.split(':');             // [h, mm, ss] or [m, ss]
  const names = ['s', 'm', 'h'];
  groups.forEach((g, gi) => {
    const unit = names[groups.length - 1 - gi];
    if (gi > 0) tokens.push({ key: `c${unit}`, ch: ':' });
    [...g].forEach((ch, i) => tokens.push({ key: `${unit}${g.length - 1 - i}`, ch }));
  });
  return tokens;
}

/**
 * Line up two strings for a `type: 'string'` change, so that only what really
 * changed moves. Both are cut into runs of digits and runs of anything else;
 * the runs are matched from the right (a digit run matches any digit run, any
 * other run only the same text). A matched digit run is keyed by place from
 * its right end, like a number; matched text keeps its keys, so it stays put.
 * Between two matches, the characters both sides share in order stay too and
 * the rest rolls (see `between`). "2–3限" → "4限": 3 rolls to 4, "2–" leaves,
 * 限 stays.
 * Returns [oldTokens, newTokens].
 */
function alignStrings(a, b) {
  const runs = s => (s.match(/\d+|\D+/gu) || []).map(text => ({ text, digit: /\d/u.test(text[0]) }));
  const A = runs(a), B = runs(b);
  const same = (x, y) => (x.digit ? y.digit : !y.digit && x.text === y.text);
  const n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      L[i][j] = same(A[i - 1], B[j - 1]) ? L[i - 1][j - 1] + 1 : Math.max(L[i - 1][j], L[i][j - 1]);
    }
  }
  const pairs = []; // matched [old run, new run], rightmost matches first
  for (let i = n, j = m; i > 0 && j > 0;) {
    if (same(A[i - 1], B[j - 1]) && L[i][j] === L[i - 1][j - 1] + 1) { pairs.push([i - 1, j - 1]); i--; j--; }
    else if (L[i - 1][j] >= L[i][j - 1]) i--;
    else j--;
  }
  pairs.reverse();
  const oldT = [], newT = [];
  // Between two matched runs, every character the two sides share in the same
  // order (their longest common subsequence) stays put — "Starts in" → "Ends in"
  // keeps "s in", "Thursday" → "Tuesday" keeps "T", "u" and "sday" — and those
  // glide over to their new places while the stretches between them roll, by
  // position.
  const between = (g, a0, a1, b0, b1) => {
    const ca = [...A.slice(a0, a1).map(r => r.text).join('')];
    const cb = [...B.slice(b0, b1).map(r => r.text).join('')];
    const n = ca.length, m = cb.length;
    const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++)
      L[i][j] = ca[i - 1] === cb[j - 1] ? L[i - 1][j - 1] + 1 : Math.max(L[i - 1][j], L[i][j - 1]);
    const pairs = [];
    for (let i = n, j = m; i > 0 && j > 0;) {
      if (ca[i - 1] === cb[j - 1] && L[i][j] === L[i - 1][j - 1] + 1) { pairs.push([i - 1, j - 1]); i--; j--; }
      else if (L[i - 1][j] >= L[i][j - 1]) i--;
      else j--;
    }
    pairs.reverse();
    let pa = 0, pb = 0;
    const seg = (k, x0, x1, y0, y1) => {
      for (let i = x0; i < x1; i++) oldT.push({ key: `g${g}x${k}c${i - x0}`, ch: ca[i] });
      for (let j = y0; j < y1; j++) newT.push({ key: `g${g}x${k}c${j - y0}`, ch: cb[j] });
    };
    pairs.forEach(([i, j], k) => {
      seg(k, pa, i, pb, j);
      oldT.push({ key: `g${g}m${k}`, ch: ca[i] });
      newT.push({ key: `g${g}m${k}`, ch: cb[j] });
      pa = i + 1; pb = j + 1;
    });
    seg(pairs.length, pa, n, pb, m);
  };
  const matched = (k, run, out) => {
    const cs = [...run.text];
    cs.forEach((ch, x) => out.push({ key: run.digit ? `m${k}d${cs.length - 1 - x}` : `m${k}c${x}`, ch }));
  };
  let pa = 0, pb = 0;
  pairs.forEach(([i, j], k) => {
    between(k, pa, i, pb, j);
    matched(k, A[i], oldT);
    matched(k, B[j], newT);
    pa = i + 1;
    pb = j + 1;
  });
  between(pairs.length, pa, n, pb, m);
  return [oldT, newT];
}

/** "1,234" and 1234 both → 1234 (text read back from the page has commas). */
function toNumber(v) {
  return typeof v === 'string' ? +v.replace(/,/g, '') : +v;
}

/**
 * Parse a string into keyed character tokens. The string is cut into runs of
 * digits and runs of everything else; a digit run is keyed by place from its
 * right end (like a number) and any other run by position from its left. So
 * "12月7日" → "12月10日" changes only the day — the 7 becomes 0 and a 1 comes
 * in — instead of shifting every character after it.
 */
function parseString(s) {
  const tokens = [];
  const runs = s.match(/\d+|\D+/gu) || [];
  runs.forEach((run, r) => {
    const chars = [...run];
    const digits = /\d/u.test(chars[0]);
    chars.forEach((ch, i) => tokens.push({ key: digits ? `r${r}d${chars.length - 1 - i}` : `r${r}c${i}`, ch }));
  });
  return tokens;
}

// ── DOM helpers ───────────────────────────────────────────────────────────────

function h(tag, cls) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  return el;
}

function face(ch, cls = '') {
  const f = h('span', 'nt-face' + cls);
  f.textContent = ch;
  return f;
}

// A slot is one place in the row. It keeps the glyph it shows in flow (`_face`,
// `_ch`); glyphs on their way out are laid over it (.nt-out) until they finish.
function staticSlot(ch) {
  const slot = h('span', 'nt-slot');
  slot._face = slot.appendChild(face(ch));
  slot._ch = ch;
  return slot;
}

// What a glyph looks like right now, mid-animation or at rest.
function glyphState(f) {
  const cs = getComputedStyle(f);
  let y = 0;
  if (cs.transform && cs.transform !== 'none') { try { y = new DOMMatrixReadOnly(cs.transform).m42; } catch (_) { /* ignore */ } }
  return { y, opacity: +cs.opacity, filter: cs.filter && cs.filter !== 'none' ? cs.filter : 'blur(0px)' };
}
const moving = f => !!f && f.getAnimations().some(a => a.playState !== 'finished' && a.playState !== 'idle');

// ── NumericText class ─────────────────────────────────────────────────────────

export class NumericText {
  /**
   * @param {string|Element} target  CSS selector or DOM element
   * @param {object} [options]
   * @param {'integer'|'decimal'|'time'|'string'} [options.type='integer']
   *        'time': the value is a number of seconds, shown as M:SS below an
   *        hour and H:MM:SS from an hour on (countdowns, timers)
   * @param {number}  [options.decimals=0]  decimal places (type:'decimal' only)
   * @param {boolean} [options.bounce=true] true: spring bounce / false: ease only
   * @param {number}  [options.stagger=40]  ms delay per changed character (left→right)
   * @param {number}  [options.duration=400] base animation duration in ms
   * @param {boolean} [options.adaptive=true] shorten the duration toward
   *                                          `minDuration` when values arrive
   *                                          faster than `duration` (crisper
   *                                          under rapid updates)
   * @param {number}  [options.minDuration=200] floor for the adaptive duration
   * @param {number}  [options.blur=0.06]   motion-blur peak as a fraction of the
   *                                         text height (0 disables)
   * @param {boolean} [options.fade=true]   cross-fade opacity between old/new glyph
   * @param {'none'|'soft'|'hard'} [options.clip='none'] how a moving glyph is
   *        cut off: 'hard' at the edges of its 1em slot; 'soft' fading out a
   *        little beyond them; 'none' not at all — glyphs only shift about half
   *        a line while they cross-fade (always, whatever `fade` says), as in
   *        SwiftUI. Glyphs at rest are clipped only with 'hard'.
   * @param {string}  [options.pre='']       prefix text (not animated)
   * @param {string}  [options.suf='']       suffix text (not animated)
   */
  constructor(target, options = {}) {
    this._el = typeof target === 'string' ? document.querySelector(target) : target;
    if (!this._el) throw new Error(`NumericText: target not found — ${target}`);
    const {
      type = 'integer', decimals = 0,
      bounce = true, stagger = 40, duration = 400,
      adaptive = true, minDuration = 200,
      blur = 0.06, fade = true, clip = 'none',
      pre = '', suf = '',
    } = options;
    this._type        = type;
    this._decimals    = decimals;
    this._bounce      = bounce;
    this._stagger     = stagger;
    this._duration    = duration;
    this._adaptive    = adaptive;
    this._minDuration = minDuration;
    this._blur        = blur;
    this._fade        = fade;
    this._clip        = TRAVEL[clip] ? clip : 'none';
    this._pre         = pre;
    this._suf         = suf;
    this._value       = null;   // last set value (null = first call)
    this._lastSetTime = 0;      // timestamp of the last animated set (adaptive)
    this._slotMap     = new Map(); // key → slot element
    this._gen         = 0;         // animation generation (invalidates stale cleanups)
    injectStyles();
    // Ensure the container is inline-flex so slots sit side by side
    this._el.style.display = 'inline-flex';
    this._el.style.alignItems = 'baseline';
    this._el.dataset.ntClip = this._clip;
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  /**
   * Set a new value. First call sets without animation.
   * Subsequent calls animate the transition (interruptible).
   *
   * @param {*} value
   * @param {object} [options]
   * @param {'up'|'down'} [options.direction] which way every changed character
   *        moves: 'up' (the new one comes in from below, as when a number grows)
   *        or 'down'. Without it, numbers follow their value and each character
   *        of a string follows its own code point.
   */
  set(value, options = {}) {
    const prev = this._value;
    this._value = value;
    if (prev === null) {
      this._render(value);
    } else if (this._format(value) === this._format(prev)) {
      // Nothing visible changes (e.g. a timer re-setting the same second):
      // leave any running animation alone instead of rebuilding under it.
    } else {
      const d = options && options.direction;
      this._animate(value, prev, d === 'up' || d === 'down' ? d : null);
    }
  }

  /** Get the current value. */
  get value() { return this._value; }

  /**
   * Change options after construction (e.g. toggle bounce at runtime).
   * Triggers no animation.
   */
  configure(options = {}) {
    Object.assign(this, {
      _bounce:      options.bounce      ?? this._bounce,
      _stagger:     options.stagger     ?? this._stagger,
      _duration:    options.duration    ?? this._duration,
      _adaptive:    options.adaptive    ?? this._adaptive,
      _minDuration: options.minDuration ?? this._minDuration,
      _blur:        options.blur        ?? this._blur,
      _fade:        options.fade        ?? this._fade,
    });
    if (TRAVEL[options.clip]) this._el.dataset.ntClip = this._clip = options.clip;
  }

  // ── Static helpers ──────────────────────────────────────────────────────────

  /**
   * Auto-initialise all elements matching `selector`.
   * Reads config from data attributes:
   *   data-nt="integer|decimal|string"
   *   data-nt-bounce="true|false"
   *   data-nt-stagger="40"
   *   data-nt-duration="400"
   *   data-nt-adaptive="true|false"
   *   data-nt-min-duration="200"
   *   data-nt-blur="0.06"
   *   data-nt-fade="true|false"
   *   data-nt-pre="¥"
   *   data-nt-suf="円"
   *   data-nt-decimals="2"
   *
   * @returns {NumericText[]} instances
   */
  static autoInit(selector = '[data-nt]') {
    return [...document.querySelectorAll(selector)].map(el => {
      const d = el.dataset;
      const nt = new NumericText(el, {
        type:        d.nt     || 'integer',
        bounce:      d.ntBounce  !== 'false',
        stagger:     Number(d.ntStagger  || 40),
        duration:    Number(d.ntDuration || 400),
        adaptive:    d.ntAdaptive !== 'false',
        minDuration: Number(d.ntMinDuration || 200),
        blur:        d.ntBlur !== undefined ? Number(d.ntBlur) : 0.06,
        fade:        d.ntFade !== 'false',
        clip:        d.ntClip || 'none',
        decimals:    Number(d.ntDecimals || 0),
        pre:         d.ntPre  || '',
        suf:         d.ntSuf  || '',
      });
      nt.set(el.textContent.trim());
      return nt;
    });
  }

  /**
   * Watch an element's textContent via MutationObserver.
   * Any time external code writes `el.textContent = newValue`,
   * NumericText intercepts and animates.
   *
   * @param {string|Element} target
   * @param {object} [options] same as constructor options
   * @returns {NumericText} instance
   */
  static observe(target, options = {}) {
    const el = typeof target === 'string' ? document.querySelector(target) : target;
    const nt = new NumericText(el, options);
    nt.set(el.textContent.trim());

    const observer = new MutationObserver(() => {
      // NumericText's own rendering also mutates the element; it only ever
      // adds <span>s, so a bare text node directly inside means someone else
      // wrote textContent. Anything else is our own work and is ignored
      // (reading it back would see both faces of every reel mid-slide).
      const external = [...el.childNodes].some(n => n.nodeType === 3 && n.data.trim());
      if (!external) return;
      const raw = el.textContent.trim();
      if (nt._format(raw) !== nt._format(nt.value)) nt.set(raw);
      else { nt._value = raw; nt._render(raw); } // same value: put the slots back
    });
    observer.observe(el, { childList: true, subtree: true, characterData: true });
    return nt;
  }

  // ── Internals ───────────────────────────────────────────────────────────────

  _format(v) {
    if (this._type === 'integer') return Math.round(toNumber(v)).toLocaleString('en-US');
    if (this._type === 'decimal') return toNumber(v).toFixed(this._decimals);
    if (this._type === 'time') {
      const t = Math.round(toNumber(v));
      const a = Math.abs(t);
      const h = Math.floor(a / 3600);
      const m = Math.floor((a % 3600) / 60);
      const ss = String(a % 60).padStart(2, '0');
      return (t < 0 ? '-' : '') + (h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`);
    }
    return String(v);
  }

  _parse(s) {
    if (this._type === 'string') return parseString(s);
    return this._type === 'time' ? parseTime(s) : parseNumeric(s);
  }

  /** Cancel every WAAPI handle attached to a slot and its glyphs (idempotent). */
  _cancelSlot(slot) {
    const kill = a => { if (a) { try { a.cancel(); } catch (_) { /* ignore */ } } };
    kill(slot._flipAnim);
    kill(slot._widthAnim);
    for (const f of slot.children) f.getAnimations().forEach(kill);
  }

  _makePre() {
    const span = h('span');
    span.dataset.ntFix = 'pre';
    Object.assign(span.style, { fontSize: '.42em', alignSelf: 'flex-start', paddingTop: '.17em', marginRight: '1px', opacity: '.6' });
    span.textContent = this._pre;
    return span;
  }

  _makeSuf() {
    const span = h('span');
    span.dataset.ntFix = 'suf';
    Object.assign(span.style, { fontSize: '.38em', alignSelf: 'flex-end', paddingBottom: '.1em', marginLeft: '3px', opacity: '.6' });
    span.textContent = this._suf;
    return span;
  }

  _render(value) {
    const el = this._el;
    // Cancel anything still in flight so a re-render never leaks animations.
    for (const [, slot] of this._slotMap) this._cancelSlot(slot);
    el.innerHTML = '';
    this._slotMap.clear();

    if (this._pre) el.appendChild(this._makePre());

    for (const { key, ch } of this._parse(this._format(value))) {
      const slot = staticSlot(ch);
      el.appendChild(slot);
      this._slotMap.set(key, slot);
    }

    if (this._suf) el.appendChild(this._makeSuf());
  }

  _animate(newVal, oldVal, direction = null) {
    const el     = this._el;
    const EASE_H = 'cubic-bezier(.4,0,.2,1)';  // widths and sideways moves
    const EASE_V = 'cubic-bezier(.34,0,.64,1)'; // a glyph redirected mid-flight
    const blurR  = this._blur;
    const clip   = this._clip;
    const T      = TRAVEL[clip];
    const fade   = this._fade || clip === 'none'; // glyphs that aren't clipped must cross-fade
    const gen    = ++this._gen;                   // supersedes every earlier clean-up
    const kill   = a => { if (a) { try { a.cancel(); } catch (_) { /* ignore */ } } };

    // Adaptive duration: when values arrive faster than the base duration, run
    // shorter (down to minDuration) so the digits keep up crisply instead of
    // lagging behind a burst of updates. The stagger shrinks with it so a short
    // animation isn't dominated by per-digit delay. A single update after a
    // pause always plays the full duration.
    const baseD = this._duration;
    const now   = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const gap   = now - this._lastSetTime;
    this._lastSetTime = now;
    const D = this._adaptive
      ? Math.round(Math.max(this._minDuration, Math.min(baseD, gap)))
      : baseD;
    const stagger = this._adaptive ? this._stagger * (D / baseD) : this._stagger;

    const newFmt    = this._format(newVal);
    const oldFmt    = this._format(oldVal);
    let newTokens, oldTokens;
    if (this._type === 'string') {
      // Strings are keyed against each other (alignStrings), so the slots on
      // screen — one per character of the old value, in order — take the old
      // tokens' keys for this round.
      [oldTokens, newTokens] = alignStrings(oldFmt, newFmt);
      const slots = [...this._slotMap.values()];
      if (slots.length === oldTokens.length) this._slotMap = new Map(oldTokens.map((t, i) => [t.key, slots[i]]));
    } else {
      newTokens = this._parse(newFmt);
      oldTokens = this._parse(oldFmt);
    }
    const newKeys   = new Set(newTokens.map(t => t.key));
    const oldMap    = new Map(oldTokens.map(t => [t.key, t]));
    const isNum     = this._type !== 'string';
    const globalUp  = direction ? direction === 'up'
      : isNum ? (toNumber(newVal) > toNumber(oldVal)) : null;

    // ── 1. Measure everything, then cancel ─────────────────────────
    // Positions and live widths of every slot, and the live look of every glyph
    // about to be replaced or dropped — before anything is cancelled, because
    // cancelling a slot's width tween reflows every slot to its right.
    const oldX = new Map(), widthNow = new Map(), live = new Map(), wasMoving = new Set();
    for (const [k, slot] of this._slotMap) {
      if (!slot.isConnected) continue;
      const r = slot.getBoundingClientRect();
      oldX.set(k, r.left);
      widthNow.set(k, r.width);
      const tok = newTokens.find(t => t.key === k);
      if (slot._face && (!tok || tok.ch !== slot._ch)) {
        live.set(k, glyphState(slot._face));
        if (moving(slot._face)) wasMoving.add(k);
      }
    }
    for (const [, slot] of this._slotMap) {
      kill(slot._flipAnim);
      kill(slot._widthAnim);
      slot.style.width = '';
    }

    // ── 2. The slots of the new value ──────────────────────────────
    // A place that is still there keeps its slot, and with it every glyph still
    // on its way in or out. Only places that are new get a slot.
    const newMap = new Map();
    const work = [];
    let staggerIdx = 0;
    for (const { key, ch } of newTokens) {
      let slot = this._slotMap.get(key);
      const isNew = !slot;
      if (isNew) { slot = h('span', 'nt-slot'); slot._ch = null; slot._face = null; }
      newMap.set(key, slot);
      if (slot._ch === ch) continue;
      const prevCh = slot._ch ?? oldMap.get(key)?.ch ?? '';
      const up = globalUp !== null ? globalUp : ch.codePointAt(0) > (prevCh.codePointAt(0) ?? 0);
      // A glyph redirected mid-flight answers at once; a change from rest
      // takes its turn in the left-to-right stagger.
      const redirect = wasMoving.has(key);
      // A glyph that has only just started coming in (a burst of updates, a
      // fast drag) takes the newer character in place and carries on: swapping
      // it for yet another layer that starts from nothing again would keep the
      // changing places nearly invisible for as long as the updates keep coming.
      const morph = redirect && now - (slot._since ?? -Infinity) < Math.min(100, D * 0.4);
      work.push({ slot, key, ch, dir: up ? 1 : -1, redirect, morph, isNew, delay: redirect ? 0 : (staggerIdx++) * stagger });
    }
    // Places that are gone become ghosts: they stay in the row, shrinking to
    // nothing while their glyph leaves, so whatever stands beside them closes up
    // smoothly. Ghosts still leaving from an earlier round keep their place.
    const oldKeys = [...oldMap.keys()];
    const ghosts = [...el.children].filter(c => c.classList && c.classList.contains('nt-ghost'));
    const newGhosts = [];
    oldKeys.forEach((key, i) => {
      const slot = this._slotMap.get(key);
      if (newKeys.has(key) || !slot || !slot.isConnected) return;
      slot.classList.add('nt-ghost');
      slot._before = oldKeys.slice(i + 1).find(k => newKeys.has(k)) || null;
      ghosts.push(slot);
      newGhosts.push({ slot, key });
    });

    // Put the row in order, moving only what has to move (a moved node keeps
    // its running animations).
    const pre = this._pre ? ([...el.children].find(c => c.dataset && c.dataset.ntFix === 'pre') || this._makePre()) : null;
    const suf = this._suf ? ([...el.children].find(c => c.dataset && c.dataset.ntFix === 'suf') || this._makeSuf()) : null;
    const row = [...newMap.values()];
    for (const g of ghosts) {
      const at = g._before ? row.indexOf(newMap.get(g._before)) : -1;
      row.splice(at < 0 ? row.length : at, 0, g);
    }
    const want = [pre, ...row, suf].filter(Boolean);
    const keep = new Set(want);
    for (const n of [...el.childNodes]) if (!keep.has(n)) n.remove();
    want.forEach((n, i) => { if (el.childNodes[i] !== n) el.insertBefore(n, el.childNodes[i] || null); });
    this._slotMap = newMap;

    // ── 3. Glyphs: the one on screen leaves, the new one comes in ───
    const anims = []; // started below, all at once
    const leave = (slot, f, from, dir, delay, redirected) => {
      f.getAnimations().forEach(kill);
      f.classList.add('nt-out');
      const to = ty(-dir * T);
      if (redirected) {
        // From exactly where it is: no restart, no bounce.
        const dur = Math.max(120, Math.round(D * 0.7));
        anims.push([f, [{ transform: `translateY(${from.y}px)`, opacity: from.opacity, filter: from.filter }, { transform: to, opacity: fade ? 0 : from.opacity, filter: 'blur(0px)' }], { duration: dur, easing: EASE_V, fill: 'both' }, true]);
        return;
      }
      const t = { duration: D, delay, fill: 'both' };
      anims.push([f, this._bounce ? springFrames(dir, T, 0) : [{ transform: ty(0) }, { transform: to }], { ...t, easing: this._bounce ? 'linear' : EASE_V }, true]);
      if (fade) anims.push([f, [{ opacity: 1, offset: 0 }, { opacity: 0, offset: 0.55 }, { opacity: 0, offset: 1 }], { ...t, easing: 'linear' }]);
      if (blurR > 0) anims.push([f, blurFrames(f.offsetHeight * blurR), { ...t, easing: 'linear' }]);
    };
    const MAX_OUT = 2;
    for (const w of work) {
      const { slot, ch, dir, delay, redirect, key, morph } = w;
      if (morph) { slot._face.textContent = ch; slot._ch = ch; continue; }
      if (slot._face) leave(slot, slot._face, live.get(key) || glyphState(slot._face), dir, delay, redirect);
      // Too many glyphs on their way out (a burst of updates): the oldest, by
      // now nearly gone, goes at once.
      const out = [...slot.querySelectorAll(':scope > .nt-out')];
      for (const f of out.slice(0, Math.max(0, out.length - MAX_OUT))) { f.getAnimations().forEach(kill); f.remove(); }
      slot.querySelector(':scope > .nt-strut')?.remove();
      const f = slot.appendChild(face(ch));
      slot._face = f;
      slot._ch = ch;
      slot._since = now + delay;
      const t = { duration: D, delay, fill: 'both' };
      if (redirect || !this._bounce) anims.push([f, [{ transform: ty(dir * T) }, { transform: ty(0) }], { ...t, easing: EASE_V }]);
      else anims.push([f, springFrames(dir, T, 1), { ...t, easing: 'linear' }]);
      if (fade) anims.push([f, [{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.12 }, { opacity: 1, offset: 0.7 }, { opacity: 1, offset: 1 }], { ...t, easing: 'linear' }]);
      if (blurR > 0) anims.push([f, null, { ...t, easing: 'linear' }, false, 'blur']);
    }
    for (const { slot, key } of newGhosts) {
      if (slot._face) leave(slot, slot._face, live.get(key) || glyphState(slot._face), globalUp === false ? -1 : 1, 0, wasMoving.has(key));
      slot._face = null;
      slot._ch = null;
      // Something in flow keeps the ghost on the text's baseline.
      if (!slot.querySelector(':scope > .nt-strut')) slot.appendChild(face('​', ' nt-strut'));
    }

    // ── 4. Widths ──────────────────────────────────────────────────
    // Every slot tweens from the width it has on screen now to the width of the
    // glyph it ends on: a new place grows from nothing, a ghost shrinks to it.
    // (A place whose slot was taken off the page by someone else, as when
    // observe() sees textContent overwritten, has no live width: it keeps its own.)
    const sized = [];
    for (const [key, slot] of newMap) sized.push({ slot, from: widthNow.has(key) ? widthNow.get(key) : (work.find(w => w.slot === slot)?.isNew ? 0 : null) });
    for (const { slot, key } of newGhosts) sized.push({ slot, from: widthNow.get(key) ?? 0, to: 0 });
    for (const s of sized) if (s.to === undefined) s.to = s.slot.getBoundingClientRect().width;
    for (const s of sized) if (s.from === null) s.from = s.to;
    for (const s of sized) s.tween = Math.abs(s.from - s.to) > 0.5;
    for (const s of sized) if (s.tween) s.slot.style.width = s.from + 'px';

    // ── 5. FLIP: sideways moves, measured with the widths locked ───
    const flips = [];
    for (const [key, slot] of [...newMap, ...newGhosts.map(g => [g.key, g.slot])]) {
      if (!oldX.has(key)) continue;
      const dx = oldX.get(key) - slot.getBoundingClientRect().left;
      if (Math.abs(dx) > 0.5) flips.push([slot, dx]);
    }

    // ── 6. Start everything at once ────────────────────────────────
    // Synchronously, so the handles exist the instant set() returns and an
    // immediate next set() always finds something to read and redirect.
    for (const [slot, dx] of flips) {
      slot._flipAnim = slot.animate([{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0)' }], { duration: D, easing: EASE_H, fill: 'both' });
    }
    for (const { slot, from, to, tween } of sized) {
      if (!tween) continue;
      slot._widthAnim = slot.animate([{ width: from + 'px' }, { width: to + 'px' }], { duration: D, easing: EASE_H, fill: 'both' });
      if (slot.classList.contains('nt-ghost')) slot._widthAnim.onfinish = () => slot.remove();
    }
    for (const g of newGhosts) if (!sized.find(s => s.slot === g.slot && s.tween)) g.slot.remove();
    for (const [f, frames, timing, removeWhenDone, kind] of anims) {
      const a = f.animate(kind === 'blur' ? blurFrames(f.offsetHeight * blurR) : frames, timing);
      if (removeWhenDone) a.onfinish = () => f.remove();
    }

    // ── Clean-up after everything finishes ─────────────────────────
    // Guarded by the generation token: only the most recent _animate ever
    // renders the final static result, so a stale timer can never wipe a newer
    // in-flight animation. _render is used because it produces a correct static
    // result even when timers were throttled in a background tab.
    const maxDelay = Math.max(0, (staggerIdx - 1) * stagger);
    setTimeout(() => {
      if (this._gen === gen) this._render(newVal);
    }, D + maxDelay + 120);
  }
}


export default NumericText;
