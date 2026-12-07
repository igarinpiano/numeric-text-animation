# numeric-text-animation

SwiftUI-style per-character slide animation for the web.

**[Live Demo](https://igarinpiano.github.io/numeric-text-animation/demo/)**

```
npm install numeric-text-animation
```

---

## Features

- 🔢 Per-digit animation — only **changed** characters move
- 🌊 Spring bounce **or** cubic-bezier ease (switchable at runtime)
- 💨 SwiftUI-style motion **blur** + opacity cross-fade on each changing glyph
- ⚡ Fully **interruptible** — change the value mid-animation and every digit
  glides on from where it was, never snapping to the start or the end
- ↔️ Proportional-font support — static chars slide horizontally via FLIP
- 📐 Decimal, integer, time (`M:SS` / `H:MM:SS`), and arbitrary string support
- ⚙️ Zero dependencies — ~3 KB gzip

---

## Quick start

### CDN (no build step)

```html
<script type="module">
  import NumericText from 'https://cdn.jsdelivr.net/gh/igarinpiano/numeric-text-animation/src/index.js';

  const nt = new NumericText('#el', { type: 'integer', bounce: true, pre: '¥' });
  nt.set(2980);   // first call — no animation
  nt.set(14800);  // animated
</script>
```

### npm

```js
import NumericText from 'numeric-text-animation';

const nt = new NumericText('#price', {
  type:    'integer',
  bounce:  true,
  stagger: 40,
  pre:     '¥',
});
nt.set(2980);
nt.set(14800);
```

---

## API

### `new NumericText(target, options)`

| Option | Type | Default | Description |
|---|---|---|---|
| `type` | `'integer'` \| `'decimal'` \| `'time'` \| `'string'` | `'integer'` | Value format. `'time'` takes a number of seconds and shows `M:SS` below an hour, `H:MM:SS` from an hour on — for countdowns and timers |
| `bounce` | `boolean` | `true` | `true` = spring bounce, `false` = ease only |
| `stagger` | `number` | `40` | ms delay per character (left → right) |
| `duration` | `number` | `400` | base animation duration in ms |
| `adaptive` | `boolean` | `true` | shorten the duration toward `minDuration` when values arrive faster than `duration`, so digits keep up crisply during a burst |
| `minDuration` | `number` | `200` | floor for the adaptive duration |
| `blur` | `number` | `0.06` | motion-blur peak as a fraction of text height — `0` disables |
| `fade` | `boolean` | `true` | cross-fade opacity between the old and new glyph (always on with `clip: 'none'`) |
| `clip` | `'none'` \| `'soft'` \| `'hard'` | `'none'` | how a moving glyph is cut off. `'none'`: not at all — glyphs shift about half a line while they cross-fade, as in SwiftUI, and may briefly pass over the lines above and below. `'soft'`: faded out a little beyond the line. `'hard'`: cut at the edges of the line, as before 0.5 (glyphs at rest are clipped too) |
| `decimals` | `number` | `0` | decimal places (type `'decimal'` only) |
| `pre` | `string` | `''` | prefix e.g. `'¥'` (not animated) |
| `suf` | `string` | `''` | suffix e.g. `'円'` (not animated) |

> **Interrupting an animation is safe.** Calling `.set()` again while a previous
> transition is still running turns the glyph that was coming in around from
> exactly where it is — its position, opacity and blur — and sends it out, while
> glyphs already on their way out carry on and the newest comes in. A glyph that
> has only just started coming in simply takes the newer character, so a fast
> stream of updates stays readable. Rapid or chaotic updates never snap, and the
> newest value always ends fully visible. With `adaptive` on (the default), a fast burst of
> updates also runs shorter (down to `minDuration`) so the digits stay in step
> with the incoming values instead of lagging behind.

### `.set(value, options?)`

Set a new value. First call initialises without animation. Setting a value that
looks the same as the current one (e.g. a timer re-setting the same second) does
nothing, so it is safe to call on every frame or tick.

```js
const left = new NumericText('#countdown', { type: 'time' });
left.set(600);  // 10:00
left.set(599);  // 9:59 — every changed digit slides down, the leading 1 slides out
```

`options.direction` (`'up'` or `'down'`) makes every changed character move the
same way: `'up'` brings the new one in from below, as when a number grows. Without
it, numbers follow their value and each character of a string follows its own code
point. Use it for text whose order the string can't show — a later date, the next
item in a list:

```js
const day = new NumericText('#day', { type: 'string' });
day.set('12月7日(月)');
day.set('12月8日(火)', { direction: 'up' });   // a later day: all of it slides up
```

With `type: 'string'`, the new text is lined up with the old one so that only
what really changed moves: text that is still there stays put, runs of digits line
up by place from the right like a number, the letters a changed word shares with
the new one stay too and glide into place (`'Starts in'` → `'Ends in'` keeps
`s in`, `'Thursday'` → `'Tuesday'` keeps `T`, `u` and `sday`), and only the rest
rolls. So
`'12月9日'` → `'12月10日'` changes only the day, and `'2–3限'` → `'4限'` rolls the 3
to a 4 while `2–` leaves and `限` stays.

### `.configure(options)`

Change options after construction — useful for toggling `bounce` at runtime.
Accepts `bounce`, `stagger`, `duration`, `adaptive`, `minDuration`, `blur`,
`fade` and `clip`.

```js
nt.configure({ bounce: false });
```

### `NumericText.autoInit(selector?)`

Auto-initialise elements via data attributes.

```html
<span data-nt="integer" data-nt-pre="¥" data-nt-bounce="true">2980</span>
```

```js
NumericText.autoInit('[data-nt]');
```

Supported attributes: `data-nt`, `data-nt-bounce`, `data-nt-stagger`, `data-nt-duration`, `data-nt-adaptive`, `data-nt-min-duration`, `data-nt-blur`, `data-nt-fade`, `data-nt-clip`, `data-nt-decimals`, `data-nt-pre`, `data-nt-suf`.

### `NumericText.observe(target, options?)`

Watch an element's `textContent` via `MutationObserver`. Any external write to the element triggers the animation automatically.

```js
NumericText.observe('#counter', { bounce: true });
document.querySelector('#counter').textContent = '14800'; // → animated
```

---

## Using with AI coding assistants

Paste the block below into an AI coding assistant (Claude, ChatGPT, Copilot, etc.)
to have it use this library correctly — it pins down the exact option names and
defaults so the assistant doesn't invent options that don't exist.

<details>
<summary>Copy-paste prompt template (Japanese)</summary>

```
数値やテキストの切り替えアニメーションには numeric-text-animation（NumericText.js）を
使ってください。SwiftUI の numericText に似た、1文字ずつスライドするアニメーションです。

- インストール: npm install numeric-text-animation
- import: import NumericText from 'numeric-text-animation';
- 基本の使い方: `new NumericText(target, options)` でインスタンスを作り、`.set(value)` で
  値を更新する。1回目の .set() はアニメーションなしの初期表示、2回目以降は自動でアニメー
  ションする。.set() はアニメーション中に何度呼んでも安全（割り込み時も途中位置から滑らか
  に追従し、スナップしない）ので、連打やライブ更新にそのまま使ってよい。
- target: CSSセレクタ文字列、または DOM要素

options（すべて省略可。他のオプション名は存在しないので使わないこと）:
  - type: 'integer' | 'decimal' | 'time' | 'string'（既定 'integer'）
    integer/decimal は桁の位で比較し、変化した桁"全部"が同じ方向へ動く（オドメーター式）。
    time は値に「秒数」を渡すと、1時間未満は M:SS、1時間以上は H:MM:SS で表示する
    （カウントダウン・タイマー向け。桁の位で比較するので 10:00 → 9:59 も正しく動く）。
    string は文字ごとに独立して比較される（大小比較ができない文字列向け。日本語や絵文字も可）。
    前の文字列と並べて比べ、残っている文字はそのまま、数字の並びは数値と同じく右からそろえ、
    その間の違う部分だけが動く（'12月9日' → '12月10日' は日だけ、'2–3限' → '4限' は 3→4 と
    「2–」が抜けるだけで「限」は動かない）。
  - decimals: number（既定 0）— type:'decimal' のときの小数桁数
  - bounce: boolean（既定 true）— true=バネのようなオーバーシュート、false=イージングのみ
  - stagger: number, ms（既定 40）— 変化した桁ごとの左→右の遅延
  - duration: number, ms（既定 400）— 基本のアニメーション時間
  - adaptive: boolean（既定 true）— .set() が duration より短い間隔で連続呼び出しされた
    とき、自動で minDuration まで短縮して追従する（連打・ライブ更新時にキレよく見せたい
    ならオン、常に一定の尺で再生したいならオフ）
  - minDuration: number, ms（既定 200）— adaptive 有効時の下限
  - blur: number（既定 0.06）— 変化中の文字にかけるモーションブラーの強さ（文字の高さに
    対する比率。0 で無効）
  - fade: boolean（既定 true）— 新旧文字のクロスフェード（clip: 'none' では常にオン）
  - clip: 'none' | 'soft' | 'hard'（既定 'none'）— 動いている文字の切り抜き方。
    'none' は切らない（SwiftUI と同じく、半行ほど動きながらクロスフェードする。動いている
    間だけ上下の行に薄くかかることがある）。'soft' は行の少し外で柔らかく消す。'hard' は
    行の上下でスパッと切る（0.5 より前の見た目。止まっている文字も切れる）
  - pre: string（既定 ''）— アニメーションしない接頭辞（例: '¥'）
  - suf: string（既定 ''）— アニメーションしない接尾辞（例: '円', '%'）

インスタンスメソッド:
  - .set(value, options?) — 値を更新（アニメーション）。表示が今と同じになる値なら何もしない
    ので、タイマーの毎フレーム・毎秒の呼び出しにそのまま使ってよい
    options.direction: 'up' | 'down'（省略可）— 変化した文字"全部"を同じ向きに動かす。
    'up' は新しい文字が下から入る（数値が増えるときの向き）。省略時は、数値は値の増減、
    string は文字ごとのコードポイントで決まる。日付や「次の項目」など、文字列だけでは
    前後が分からないものに使う。例: day.set('12月8日(火)', { direction: 'up' })
  - .value — 現在の値（getter）
  - .configure(options) — bounce/stagger/duration/adaptive/minDuration/blur/fade/clip のみ
    実行時に変更可能（アニメーションは発火しない）。type/decimals/pre/suf はコンストラクタ
    でのみ指定可能で、configure() では変更できない（無視される）。変えたい場合は新しい
    インスタンスを作り直すこと。

静的メソッド:
  - NumericText.autoInit(selector = '[data-nt]') — data-nt / data-nt-bounce /
    data-nt-stagger / data-nt-duration / data-nt-adaptive / data-nt-min-duration /
    data-nt-blur / data-nt-fade / data-nt-clip / data-nt-decimals / data-nt-pre / data-nt-suf
    属性を読み取って一括初期化する
  - NumericText.observe(target, options) — MutationObserver で textContent の変更を
    自動検知してアニメーションする

サンプルコード:

import NumericText from 'numeric-text-animation';

const price = new NumericText('#price', {
  type: 'integer',
  pre: '¥',
  bounce: true,
});

price.set(2980);   // 初期表示（アニメーションなし）
price.set(14800);  // ここでアニメーションして切り替わる

上記の options 一覧・デフォルト値・メソッドシグネチャを正として実装し、存在しない
オプション名やメソッドを作らないこと。
```

</details>

---

## Build

```sh
npm install
npm run build   # → dist/
```

Outputs:

- `dist/numeric-text-animation.js` — ESM
- `dist/numeric-text-animation.cjs` — CommonJS
- `dist/numeric-text-animation.min.js` — IIFE minified (script tag / CDN)

---

## License

Apache License 2.0 — see [LICENSE](./LICENSE) for details.
