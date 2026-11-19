# OpenGraph and Social Metadata Reference

A LightCMS entry should share well when a writer posts its URL to a chat, social network, or issue tracker. The template owns the `<head>` tags; the writer owns the title, description, and optional image. If the template leaves `og:*` tags out or builds them with root-relative paths, every shared link gets a broken preview that the writer cannot fix from the editor.

## Minimum tag set

Put these in the base layout so every rendered page has them, and override the per-page values in the page or single template:

| Tag              | Value                                                            | Notes                                                      |
| ---------------- | ---------------------------------------------------------------- | ---------------------------------------------------------- |
| `og:title`       | Page title, falling back to the site title                       | Same shape as `<title>`                                    |
| `og:description` | Page description, falling back to the site description           | One sentence; reuse `description`                          |
| `og:type`        | `website` for home/section pages, `article` for posts            |                                                            |
| `og:url`         | **Absolute** canonical URL of the page                           | Include the GitHub Pages project path if any               |
| `og:image`       | **Absolute** URL of the preview image                            | 1200×630 PNG/JPEG/WebP; site default if the entry has none |
| `og:image:alt`   | Short alt text for the image                                     | Use the post title as a fallback                           |
| `twitter:card`   | `summary_large_image` when `og:image` is present, else `summary` | Twitter/X reads `og:*` as fallbacks                        |

Also emit `<link rel="canonical">` with the same absolute URL as `og:url`. Do not emit `noindex` or social tags for pages that are excluded from the build.

## The writer-facing image field

`image` is **not** one of LightCMS's built-in form fields. LightCMS preserves it through the additional-fields drawer, but a writer may never see it. Design the template so a missing `image` still produces a valid `og:image`:

1. Ship a site-wide default preview image in the generator's static folder (`static/og-image.png`, `public/og-image.png`, `assets/og-image.png`, etc.) and reference it from the site config or layout.
2. Let a post override it with `image: /images/my-post.png` (repo-relative) or `image: https://...` (absolute).
3. Leave `image` out of the required front matter contract; document it as optional.
4. Keep one writer-facing field. Do not inject duplicate generator-specific blocks (for example Zola's `extra.image`) into content files to make the field readable; read it in the template, or declare it in the generator's schema when the generator strips unknown keys. See [Top-level custom fields across generators](#top-level-custom-fields-across-generators).

Do not make `og:image` depend on an extra field the writer must remember to fill in, and do not depend on `slug`, `permalink`, or `path` front matter to derive the page URL. Use the page's real permalink.

## Absolute URLs and the base path

`og:url` and `og:image` are consumed by external crawlers, so relative paths fail. Both must include the deployed origin **and** the project path. Use the generator's base-aware URL helper rather than hardcoding `/...`:

| Generator | Absolute URL helper                                                            | Notes                                                                                                         |
| --------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Hugo      | `urls.AbsURL "images/og.png"` (alias `absURL`)                                 | Omit the leading slash: `/images/og.png` discards the `baseURL` path. For a page, use `.Permalink`.           |
| Astro     | `new URL(Astro.url.pathname, Astro.site)`                                      | Requires `site` in `astro.config.mjs`; prefix asset paths with `import.meta.env.BASE_URL`.                    |
| Zola      | `get_url(path="images/og.png", trailing_slash=true)`                           | Returns a full URL including `config.base_url`; for a page use `page.permalink` or `get_url(path=page.path)`. |
| Eleventy  | An `absoluteUrl` filter built from a configured site URL plus the `url` filter | Eleventy's `url` filter only adds `pathPrefix`; it does not add the origin.                                   |
| Jekyll    | `{{ "/assets/og.png" \| absolute_url }}`                                       | Prepends both `url` and `baseurl` from `_config.yml`.                                                         |
| Zine      | Layout-owned `<head>` with the site's configured origin                        | No built-in helper; keep the origin in one place in the layout.                                               |
| mdBook    | No native per-page `<head>` control                                            | Do not promise per-page OG tags; see [mdbook.md](mdbook.md).                                                  |

If an external absolute URL is already in `image` (`https://...`), pass it through unchanged instead of joining it to the site origin.

## Per-generator wiring

- **Hugo:** read `.Params.image` (or `.Params.extra.image` only when migrating from Zola) in `layouts/_default/baseof.html` or `single.html`, and fall back to `urls.AbsURL "og-image.png"`. Use `.Permalink` for `og:url` and `.Description` / `.Site.Params.description` for `og:description`. Hugo escapes values printed directly in HTML templates; when writing values into generated resources via `resources.ExecuteAsTemplate`, pass them through `transform.HTMLEscape` (`htmlEscape`). See [Hugo](#hugo).
- **Astro / Starlight:** set `site` and `base` in `astro.config.mjs`. Add `image: z.string().optional()` to `docsSchema({ extend: ... })` if writers should be able to set it, otherwise the field is stripped. Starlight builds its own `<head>` metadata, so wire `og:*` tags through its head customization or a custom layout. See [Astro and Starlight](#astro-and-starlight).
- **Zola:** Zola drops unknown top-level front matter keys, so a LightCMS top-level `image:` is not visible as `page.extra.image` (on 0.23.6, `page.extra` is empty). Read `image:` from the raw front matter with `load_data` + `regex_replace` instead of committing `extra:` blocks; see [Zola: top-level `image:` without `extra:` blocks](#zola-top-level-image-without-extra-blocks). Native Zola sample posts may put `image` under `extra` and read `page.extra.image`. Fall back to `config.extra.og_image` or `static/og-image.png`. Use `page.permalink` for `og:url`.
- **Eleventy:** define a site origin (for example in `package.json` or an env-driven global data file) and add a filter that resolves a path through `url` (for `pathPrefix`) and then prefixes the origin. Keep `addPassthroughCopy` for the image directory. Read the front matter key as `image`, not `page.image`. See [Eleventy](#eleventy).
- **Jekyll:** set `url` to the origin only and `baseurl` to `/<repo>`; use `absolute_url` for `og:url` and `og:image`, and `page.image` with a `site.og_image` fallback. See [Jekyll](#jekyll).
- **Zine:** the `.shtml` layout owns `<head>`; add `image` to `.smd.ziggy-schema` and confirm that converted `.smd` front matter keeps `image` before referencing it. See [Zine](#zine).
- **mdBook:** no per-page front matter or head override; treat OG previews as a host-level concern, not a template promise. See [mdBook](#mdbook).

When moving front matter between generators (for example moving `image` and `keywords` to or from Zola's `extra`), see [frontmatter-adapter.md](frontmatter-adapter.md).

## Top-level custom fields across generators

LightCMS writes additional fields such as `image:` at the top level of the YAML front matter. Generators differ in what they do with keys they do not recognize. Do not fix this by injecting a duplicate block (`extra:` on Zola, `params:` or a nested copy elsewhere) into content files. Pick the read path for the generator from this table, then see the notes below it:

| Generator     | What happens to a top-level `image:`                  | Read it as                                      | Action                                                                                           |
| ------------- | ----------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Hugo          | Preserved in `.Params` (keys are lowercase)           | `.Params.image`                                 | Use directly; no schema or raw parsing needed                                                    |
| Astro / Starlight | Stripped unless the collection schema declares it | `entry.data.image`                              | Add `image: z.string().optional()` to the schema                                                |
| Eleventy      | Preserved in the template data cascade                | `image` (not `page.image`)                      | Use directly; `page` is Eleventy's own metadata object                                          |
| Jekyll        | Preserved in `page`                                   | `page.image`                                    | Use directly; `jekyll-seo-tag` also reads it if used                                             |
| Zola          | Unknown top-level keys are dropped                     | Raw front matter via `load_data` + `regex_replace`, or `page.extra.image` when content uses `extra:` | Read the Markdown text in the template; do not commit `extra:` blocks                         |
| Zine          | Ziggy schema defines the accepted fields               | Schema field in the `.shtml` layout              | Add `image` to `.smd.ziggy-schema` and confirm `md2smd` keeps it                                 |
| mdBook        | No front matter support at all                         | None                                            | Strip YAML before build; emit only a site-wide default                                         |

### Hugo

Top-level unknown keys are preserved in `.Params`. Read `.Params.image`; do not read `.Params.extra.image` unless the content really nests `image` under `extra:` (for example a migrated Zola source). The field works the same in YAML, TOML, and JSON front matter. Keep a full `https://...` value unchanged, and strip a leading `/` before `urls.AbsURL` so the GitHub Pages project path is kept:

```go-html-template
{{- $image := .Params.image | default "og-image.png" -}}
{{- if not (findRE `^https?://` $image) -}}
  {{- $image = urls.AbsURL (replaceRE `^/` "" $image) -}}
{{- end -}}
<meta property="og:image" content="{{ $image }}" />
```

### Astro and Starlight

Astro validates collection front matter with a Zod schema and strips keys that are not declared. Add `image` to the schema so the writer's field survives; do not add a duplicate front matter block:

```ts
export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({
      extend: z.object({
        image: z.string().optional(),
      }),
    }),
  }),
};
```

Read `entry.data.image` from the collection entry (in a Starlight head override, use the entry from `Astro.locals.starlightRoute`). For a plain Astro content collection, declare `image` in that collection's schema too. Resolve repo-relative values with `new URL(image, Astro.site)` after prefixing `import.meta.env.BASE_URL`, and pass absolute `https://...` values through unchanged.

### Eleventy

Eleventy places front matter keys directly in the template data cascade, so the field is `image`. Do not write `page.image`: `page` is Eleventy's own meta object (URL, file slug, dates), not the front matter. No schema change or raw parsing is needed:

```njk
<meta property="og:image" content="{{ (image or '/og-image.png') | url | absoluteUrl }}" />
```

### Jekyll

Jekyll exposes every front matter key as `page.<key>`, so `page.image` works with no config change. No mirror block is needed:

```liquid
<meta property="og:image" content="{{ page.image | default: '/assets/og-image.png' | absolute_url }}" />
```

If the site uses `jekyll-seo-tag`, it reads the same `page.image` field; keep the fallback default in the layout or config as well.

### Zine

Zine does not accept arbitrary front matter. Add an optional `image` field (string) to `content/.smd.ziggy-schema`, make sure `md2smd` and `fetch.js` preserve the writer's top-level YAML `image` in the converted `.smd` front matter, and read that field in the `.shtml` layout that owns `<head>`. If the conversion cannot preserve it, use only a site-wide default and do not promise per-page previews.

### Zola top-level `image:` without `extra:` blocks

Zola parses only its built-in page and section keys at the top level. It accepts other keys but discards them: on Zola 0.23.6, a page with `image: /foo.webp` renders with `page.extra` empty. LightCMS writes additional fields such as `image:` at the top level, so a template that reads `page.extra.image` gets nothing unless the content adds an `extra:` block.

Do not solve this by committing a duplicated `extra:` block into every Markdown file. Keep only the writer's top-level `image:` and read it from the raw Markdown in the template. `load_data(path=..., format='plain')` returns a Markdown file as text, and Zola's `matching` test and `regex_replace` filter accept regular expressions. This `templates/partials/card.html` covers both pages and section pages:

```html
{%- set source_path = '' -%}
{%- if page is defined -%}
	{%- set source_path = 'content/' ~ page.relative_path -%}
{%- elif section is defined -%}
	{%- set source_path = 'content/' ~ section.relative_path -%}
{%- endif -%}
{%- set image_pattern = `(?ms)\\A(?:---|\\+\\+\\+)\\r?\\n.*?^image:[ \\t]*(?:[>|][+-]?[ \\t]*\\r?\\n[ \\t]*|['\"]?)([^\\r\\n'"#]+?)[ \\t]*(?:\\r?\\n|['\"]|$).*\\z` -%}
{%- if source_path -%}
	{%- set raw_source = load_data(path=source_path, format='plain') -%}
{%- else -%}
	{%- set raw_source = '' -%}
{%- endif -%}
{%- if raw_source is matching(pat=image_pattern) -%}
	{%- set card_image = raw_source | regex_replace(pattern=image_pattern, rep='$1') -%}
	{%- if card_image is matching(pat='^https?://') -%}
		{{ card_image }}
	{%- else -%}
		{{ get_url(path=card_image) }}
	{%- endif -%}
{%- elif config.extra.og_image is defined -%}
	{{ get_url(path=config.extra.og_image) }}
{%- else -%}
	{{ get_url(path='og-image.png') }}
{%- endif -%}
```

Rules that make this work:

- `load_data` resolves paths from the site root, so prefix with `content/` and use `page.relative_path` or `section.relative_path`.
- Double every backslash inside the Tera string (`\\A`, `\\r?\\n`, `\\t`). Tera processes escapes in string literals, including backticks; a single `\A` fails the build with `unexpected escape character`.
- End the pattern with `.*\\z`. `regex_replace` replaces the matched part of the whole input and returns the whole string, so without an end anchor the output is the image value followed by the rest of the Markdown.
- Handle the three YAML shapes: inline (`image: path`), quoted (`image: "path"`), and folded block (`image: >-` with an indented next line).
- Pass absolute `https://...` values through unchanged; resolve repo-relative values with `get_url(path=...)`.
- Fall back to `config.extra.og_image`, then `static/og-image.png`, when the field is absent.
- If the content does put `image` under `extra:` (native Zola sample posts, or an adapter whose output the team accepts), read `page.extra.image` instead.

Verify with `zola build` and scan every rendered HTML file: each `og:image` is one line that starts with `http` or `/`, posts with top-level `image:` use that image, pages without it use the default, and no `extra:` block exists in the Markdown.

### mdBook

mdBook has no front matter; a chapter's YAML is rendered as text unless a strip step removes it before the build (see [mdbook.md](mdbook.md#front-matter-does-not-exist)). Do not tell writers to add `image:` to chapters and expect a per-page preview. Emit a site-wide OG default from `theme/head.hbs` if the book needs social metadata, or treat OpenGraph as a host-level concern. A per-page preview requires a custom preprocessor that extracts the field before mdBook renders the page.

## Failure modes

| Symptom                                         | Likely cause                                         | Fix                                                                                        |
| ----------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `og:image` 404s only on GitHub Pages            | Root-relative `/images/...` without the project path | Use the generator's base-aware helper                                                      |
| `og:url` points at `localhost` or `example.com` | Hardcoded or unset site origin                       | Set `baseURL`/`site`/`url` to the deployed origin                                          |
| Social card is blank on every new post          | No site-wide default image                           | Ship a default OG image and fall back to it                                                |
| Preview shows wrong title/description           | Template only uses site-level tags                   | Override with page `title`/`description`                                                   |
| `image:` is ignored in Hugo                    | Template reads `.Params.extra.image` or another nested key | Read `.Params.image` (or keep nested access only for migrated content)                 |
| `image:` is ignored in Jekyll or Eleventy     | Template reads a nested key or `page.image` in Eleventy | Use `page.image` in Jekyll and top-level `image` in Eleventy                               |
| Astro / Starlight `image` is undefined        | Field is not in the collection Zod schema           | Add `image: z.string().optional()` to the schema; Zod strips undeclared keys                 |
| Zine build or conversion rejects `image:`      | Ziggy schema does not define the field              | Add `image` to `.smd.ziggy-schema` and verify `md2smd` preserves it                          |
| mdBook chapter shows YAML text                 | mdBook has no front matter and no strip step        | Strip YAML into a build copy; do not promise per-page OG tags                                |
| Zola post `image:` is ignored                   | Zola drops unknown top-level keys; template reads `page.extra.image` | Read top-level `image:` from raw Markdown, or put `image` under `extra` in native posts |
| `og:image` contains a newline or body text      | On Zola, `regex_replace` returned the whole file because the pattern did not match to the end | Anchor the Zola pattern with `.*\\z` so only the captured value remains         |
| Draft leaks into a social preview               | Generator writes draft HTML                          | Honor the draft flag; see [content-contract.md](content-contract.md#drafts-and-scheduling) |
| Preview image is clipped or rejected            | Wrong dimensions or format                           | Use 1200×630 PNG/JPEG/WebP under the crawler size limit                                    |

## Verify before handing off

Build from a clean checkout and inspect the generated HTML for the home page and one post:

```bash
grep -E 'og:(title|description|type|url|image)|twitter:card|rel="canonical"' \
  public/posts/first-post/index.html
```

- [ ] `og:url` and `<link rel="canonical">` are absolute and include the project path on GitHub Pages.
- [ ] `og:image` is absolute, returns 200 when fetched, and is 1200×630.
- [ ] A post with no `image` in front matter still gets the site default image.
- [ ] A post with `image` set gets that image, with the origin preserved for external URLs.
- [ ] Hugo, Jekyll, and Eleventy read the top-level `image:` field directly, with no duplicated nested block in the Markdown.
- [ ] Astro / Starlight declares `image` in its collection schema, so the field is not stripped.
- [ ] Zine's Ziggy schema and `md2smd` preserve `image`; mdBook strips YAML before build and does not promise per-page previews.
- [ ] On Zola, a post with top-level `image:` (inline, quoted, or `>-`) gets that image without an `extra:` block in the Markdown.
- [ ] Every `og:image` value is a single line that starts with `http` or `/`.
- [ ] `og:title` and `og:description` match the page, not just the site name.
- [ ] No `localhost`, `example.com`, or org-domain URL appears in the deployed tags.
