# CJK / Chinese typography — overrides for Chinese-language pages

**This file is the single source of truth when the page's primary content language is Chinese (or Chinese-dominant CJK mix). It overrides the corresponding rules in [`typography.md`](typography.md).** Rules not mentioned here (the 2+1 family ceiling, scale ratios, weight-contrast discipline, semantic heading order) apply unchanged. "CJK" below means Han characters; notes cover Simplified Chinese first, with Traditional variants flagged.

## When this file applies

Load it alongside `typography.md` whenever the artifact's body copy, headings, or UI labels are primarily Chinese. Mixed pages (Chinese body + Latin brand names / numbers) are the normal case, not the exception — this file handles them.

## 1 · Font stacks — the token pattern

Chinese pages pair a **Latin face** (for numerals, brand names, code) with a **CJK face** (for Han text), in one fallback chain per token. The 2+1 rule counts *roles*, not files: one display chain, one body chain, one optional outlier chain.

```css
:root {
  /* Display — serif-led editorial voice */
  --font-display: "Noto Serif SC", "Source Han Serif SC", "Source Han Serif CN",
                  "Songti SC", "STSong", "SimSun", serif;
  /* Body — system-first sans */
  --font-body: -apple-system, BlinkMacSystemFont, "PingFang SC",
               "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC",
               "Source Han Sans SC", sans-serif;
  /* Outlier — mono for data / code / eyebrows */
  --font-outlier: "SF Mono", "Cascadia Mono", "JetBrains Mono", Consolas,
                  "Courier New", monospace;
}
```

Put the most distinctive face first, system fallbacks after. Every chain must end in the generic family (`serif` / `sans-serif` / `monospace`).

**Sans vs serif discipline carries over:** a serif-display + sans-body pairing reads as editorial (报告、研报、长文档); all-sans reads as modern-minimal (产品页、SaaS); all-serif is Luxury/古典 — rare on screen. Do not mix two CJK families on one page beyond the 2+1 roles (e.g. 宋体标题 + 黑体正文 + 楷体引用 = the CJK four-family slop equivalent).

## 2 · Loading strategy — mainland network reality

`typography.md` names Google Fonts the default source. **For Chinese-targeted pages this inverts:**

- **Default: system CJK stacks.** PingFang SC (macOS/iOS), Microsoft YaHei (Windows), Source Han/Noto (Linux, Android) cover essentially every device. Zero network cost, zero FOUT, works offline and behind the GFW.
- **Google Fonts is unreliable in mainland China** (frequently unreachable or multi-second stalls). Never make rendering depend on it. If a webfont is used at all, it is an *enhancement layer*: list it first in the chain, always with `font-display: swap`, and accept that many users will see the system fallback — design so the fallback still looks deliberate.
- **Never self-host full CJK font files** (4–16 MB per weight). If a webfont CJK face is truly required, use a service that serves unicode-range subsets (Google Fonts' Noto SC splits into ~100 subsets; the browser downloads only the glyphs on the page), or subset the font yourself to the page's characters.
- The `size-adjust` / ascent-override metric-matching rule in `typography.md` is **waived for CJK chains** — CJK fallback metrics differ too much between PingFang / YaHei / Noto for overrides to help; accept the swap.

## 3 · Weights — verify the file actually ships them

- **Noto Sans/Serif SC and Source Han: 7 real weights** (100–900). Safe to commit to extremes (300 vs 800).
- **PingFang SC: 6 weights.** Safe.
- **Microsoft YaHei: effectively 3** (Light / Regular / Bold). Do not design with 200/900 extremes on a YaHei-first stack — the browser will synthesize, which `typography.md` already bans; CJK makes the ban *stricter*, not looser.
- **SimSun / 宋体: one real weight.** Never bold it — synthesized bold on SimSun is the single ugliest CJK rendering failure. Need a bold serif moment? Use Noto Serif SC / Source Han Serif.
- The "contrast by ≥ 300 units" rule still applies — but check the *weakest* font in the chain supports both ends.

## 4 · Italic — banned on CJK everywhere

Han type has no italic tradition; browsers fake it with a mechanical oblique skew that breaks stroke structure and reads as a rendering bug. The skill's italic-header ban extends to **all CJK text, including body emphasis**:

- ❌ `font-style: italic` on any element containing Han characters.
- ✅ Emphasis alternatives: **weight** (600/700), **accent colour**, **drawn underline**, or **着重号** via `text-emphasis: filled dot` (add `-webkit-text-emphasis` for compatibility) — the proper Chinese emphasis mark.
- Latin runs inside Chinese text may keep italics only if wrapped in their own element (`<em lang="en">`), which is rarely worth it — prefer weight.

## 5 · Case, tracking, and the label pattern

- **`text-transform: uppercase` is meaningless on Han characters** — never apply it to any element that contains them. Gate 55's all-caps rules simply don't fire on pure-CJK heads.
- **No small caps on CJK.** `font-variant-caps` does nothing for Han.
- **The CJK label/eyebrow pattern = tracked-out short text.** Where Latin themes use `0.08–0.14em` tracked uppercase labels, the Chinese equivalent is letter-spacing `0.1em–0.25em` on a 4–10 character label (例：`战略研讨` → `战 略 研 讨`). This is allowed and encouraged; it is *not* a violation of the body-tracking ban.
- **Body copy tracking: 0, always.** Never letter-space Chinese paragraphs.
- **Display tracking:** the Latin `-0.02em` tight-tracking rule relaxes to `0` for CJK — Han glyphs are already full-width and optically tight; negative tracking collides strokes.

## 6 · Measure, line-height, scale buckets

- **Measure: 28–40 characters per line** for Chinese prose (≈ `max-width: 30em–38em` at body size, since 1 Han glyph ≈ 1em). The `45–75ch` rule and `max-width: 65ch` default do **not** apply — `ch` measures Latin "0" width and produces comically wide CJK lines. Gate 25 fires against the 28–40em band instead.
- **Body line-height: 1.7–1.9.** Han glyphs are monospaced-density squares; 1.5–1.65 (Latin comfort zone) reads cramped. Display/heads: 1.3–1.5.
- **Hero headline buckets are halved for CJK** — one Han glyph carries the visual width of ~2 Latin chars and far more meaning per glyph:

  | Headline length (Han chars) | Size cap |
  | --- | --- |
  | ≤ 10 chars | full `--text-display` |
  | 11–25 chars | `--text-display` (default sweet spot) |
  | 26–45 chars | cap at `--text-display-s`; consider eyebrow + headline split |
  | > 45 chars | rewrite shorter — same AI tell as a 100-char Latin headline |

- **Justified CJK text needs no `text-align: justify`** — per-character line breaking justifies naturally. Setting `justify` on mixed CJK+Latin creates rivers around Latin runs. Leave default (`start`).

## 7 · Punctuation — full-width, and the quote forms

- Use full-width punctuation in Chinese text: `。 ， 、 ； ： ？ ！ （） 《》 〈〉`. Never half-width `,.:;?!()` inside Chinese sentences.
- **Quotes:** mainland convention is curly full-width `“ ” ‘ ’`; Taiwan convention is `「 」 『 』`. Pick one convention per page and hold it. The skill's "no straight quotes" ban applies to both.
- **Dash:** the Chinese em dash is `——` (double-width, no spaces around it). Ellipsis is `……` (two U+2026). `typography.md`'s `--` and `...` bans map to these forms.
- **Numbers and Latin brand names** inside Chinese text stay half-width (`2026 年`、`WarrenQ 产品`), and do **not** get manually inserted spaces around them — consistent no-space style is the mainland publishing norm; engine auto-spacing is fine either way.

## 8 · Mixed Latin/CJK runs

- Numerals, tickers, percentages, and Latin brand names render from the Latin part of the chain — keep `font-variant-numeric: tabular-nums` on data displays (works in CJK fonts too).
- **Long Latin tokens inside Chinese prose** (URLs, model names, file paths) still need `overflow-wrap: anywhere; min-width: 0` per gate 51 — Han text wraps per-character, but a 40-char Latin token has no break opportunity without it.
- `word-break: keep-all` is a Korean rule — do **not** apply to Chinese; per-character breaking is correct Han behaviour.

## 9 · What does NOT change

- The 2+1 family ceiling (counted per chain/role).
- Scale ratios (1.25 major third etc.) and the ≤ 5 sizes rule.
- Weight-contrast discipline (≥ 300 units), no-synthesis rule (stronger here, §3).
- Semantic heading order, `h1 → h2 → h3`.
- Tabular numerals on data, `font-display: swap` when any webfont is used.
- Every colour rule — colour is language-agnostic (and on this fork, governed by [`legacy-color.md`](legacy-color.md)).

## Pre-ship CJK self-check

1. No `font-style: italic` touches any Han character.
2. Every CJK weight used is a real weight of the weakest font in the chain (no synthesized bold, especially on SimSun).
3. Prose measure lands in 28–40 chars/line; body line-height ≥ 1.7.
4. No uppercase / small-caps transforms on Han elements; labels use tracked-out spacing instead.
5. Page renders fully with **webfonts disabled** — system fallback chain carries the design on its own.
