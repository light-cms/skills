# SKILL: Refactor inline OG/Twitter card logic into a shared `card.html` partial (Zola / Tera)

```yaml
---
name: zola-og-card-partial
description: Extract duplicated Open Graph / Twitter card image resolution from Zola (Tera) templates into a single reusable partial that emits one image URL, then wire head.html, JSON-LD, and twitter meta tags to it.
when_to_use: |
  - The same og:image / twitter:image resolution logic appears in more than one template (head.html, rss.xml, sitemap, structured data).
  - You want a single source of truth for "which image represents this page".
  - You are adding a site-wide opt-out (e.g. config.extra.card = false) that must apply to all consumers.
---
```

## Background

Zola's `head.html` typically resolves a page's social card image inline:

```jinja
{%- set og_image_raw = "" -%}
{%- if page?.extra?.banner %}{%- set og_image_raw = page.extra.banner -%}
{%- elif page?.extra?.image %}{%- set og_image_raw = page.extra.image -%}
{%- endif %}
{%- if og_image_raw %}
  {%- if og_image_raw is matching(pat='^https?://') %}...https passthrough...
  {%- elif og_image_raw is starting_with(pat='/') %}...get_url(path=...)...
  {%- else %}...current_url ~ raw...
{%- endif %}
```

This block is copied verbatim into every consumer. The skill is to collapse it into `templates/partials/card.html` and have every consumer `include` it.

## Procedure

### Step 1 — Create `templates/partials/card.html`

The partial **must emit exactly one string**: the resolved image URL. No HTML, no whitespace. Callers `trim`.

```jinja
{#- Emits one absolute image URL for the page's social card. -#}
{%- set og_image_raw = "" -%}
{%- if page?.extra?.banner -%}
  {%- set og_image_raw = page.extra.banner -%}
{%- elif page?.extra?.image -%}
  {%- set og_image_raw = page.extra.image -%}
{%- endif -%}

{%- if og_image_raw -%}
  {%- if og_image_raw is matching(pat='^https?://') -%}
    {%- set image = og_image_raw -%}
  {%- elif og_image_raw is starting_with(pat='/') -%}
    {%- set image = get_url(path=og_image_raw) -%}
  {%- else -%}
    {%- set image = current_url ~ og_image_raw -%}
  {%- endif -%}
{%- else -%}
  {%- set image = get_url(path=config.extra.default_card | default(value="img.jpg")) -%}
{%- endif -%}
{{ image }}
```

Use `{%- ... -%}` everywhere so the file's newlines never leak into the URL.

### Step 2 — Capture it in `head.html`

```jinja
{%- set meta_image %}{% include 'partials/card.html' %}{% endset -%}
```

The output is a **string**, not a Tera variable — you cannot read it back into scope. Any value that previously depended on the pre-include locals (`og_image_is_custom`, `og_image_type`, `og_image_alt`) must be recomputed elsewhere or dropped.

### Step 3 — Replace every consumer

| Consumer                     | Before                       | After                                                                                                                 |
| ---------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `og:image`                   | `{{ image }}`                | `{{ meta_image \| trim \| safe }}`                                                                                    |
| `og:image:alt`               | `{{ og_image_alt }}`         | `{{ meta_title \| trim }}`                                                                                            |
| `twitter:image`              | `{{ image }}`                | `{{ meta_image \| trim \| safe }}`                                                                                    |
| `twitter:image:alt`          | `{{ og_image_alt }}`         | `{{ meta_title \| trim }}`                                                                                            |
| `twitter:card`               | `{{ twitter_card }}`         | `{% if config.extra.card is defined and config.extra.card == false %}summary{% else %}summary_large_image{% endif %}` |
| JSON-LD `"image"`            | `{{ image \| json_encode }}` | `{{ meta_image \| trim \| json_encode \| safe }}`                                                                     |
| `og:image:width/height/type` | conditional                  | **remove** (see pitfall 2)                                                                                            |

### Step 4 — Add the opt-out flag to `config.toml`

```toml
[extra]
# Set to false to force twitter:card = "summary" (small preview).
# Leave unset/true for "summary_large_image".
# card = false
```

## Verification checklist

- [ ] `card.html` emits **only** the URL: run a build and `curl` the generated HTML; `og:image` content must be a bare `https://…` with no leading/trailing newline.
- [ ] Page with `extra.banner` → banner URL appears; page with `extra.image` → image URL appears; page with neither → default card appears.
- [ ] `og:image:alt` / `twitter:image:alt` are non-empty and equal `meta_title`.
- [ ] `twitter:card` is `summary_large_image` by default, `summary` when `extra.card = false`.
- [ ] JSON-LD `"image"` field is a valid JSON string (no stray whitespace).
- [ ] `grep -rn "og_image_raw" templates/` → only `card.html` matches.
- [ ] `grep -rn "og_image_width\|og_image_height\|og_image_type" templates/` → zero matches (or re-added intentionally).

## Pitfalls

1. **Whitespace leakage.** Tera includes preserve surrounding newlines. Always `| trim` at the call site _and_ use `{%- -%}` inside the partial. Forgetting `trim` produces `content="\n  https://…\n"` which silently breaks every crawler.
2. **Lost `og:image:width/height/type`.** Those tags were derived from the pre-include `og_image_is_custom` / extension-match locals. Once you move to a string-emitting partial, they cannot be computed without re-parsing the URL. Options:
   - Re-add them in `head.html` by regex-testing `meta_image` (you still have the string).
   - Have `card.html` emit a JSON object instead of a bare URL, and `from json` it in `head.html`. More invasive, but restores full fidelity.
   - Accept the loss (LinkedIn/Discord/Slack may fall back to guessing dimensions).
3. **Alt text semantics changed.** `banner_alt` is no longer consulted; alt is now `meta_title`. If pages set `extra.banner_alt`, this is a regression — either keep `og_image_alt` computed in `head.html` from `page.extra.banner_alt` directly, or document the change.
4. **Inverted default.** Old code defaulted to `summary` unless a custom image existed; new code defaults to `summary_large_image` unless `extra.card == false`. Confirm `card.html`'s fallback image is actually large-image-worthy (the old 137×169 portrait fallback is **not** — it was sized for `summary`).
5. **`include` cannot return a value into scope.** `{% set meta_image %}…{% include … %}{% endset %}` yields a string only. Anything you need _typed_ (booleans, per-image metadata) must be computed inside `card.html` and emitted as JSON, or kept outside.
6. **Unrelated diff hygiene.** The same patch also removed `workflow_dispatch:` from `build.yaml`. That is orthogonal to the card refactor; it removes the manual "Run workflow" button. Call it out separately in the PR description so it isn't buried.

## Optional follow-up

If `card.html` is later needed by `rss.xml`, `atom.xml`, or any non-Tera consumer, the string contract still holds — those are Jinja/XML contexts that only need the URL. If you need dimensions back, upgrade the contract to:

```jinja
{{ {"url": image, "type": og_image_type, "width": …, "height": …} | json_encode }}
```

and change every caller to `{{ meta_image | trim | json_encode | safe }}` / `from json` accordingly.
