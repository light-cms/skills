# Template Quality Checklist

Use this after building or porting a template, and before calling the work finished. A template is a product someone else will copy; "it builds on my machine" is not the bar.

## Discovery

- [ ] The content root is a top-level directory LightCMS can list.
- [ ] The README states the collection name and the writer-facing folder.
- [ ] Hidden or framework-internal folders are not the only place content lives.
- [ ] `SUMMARY.md` (mdBook) or section indexes are present and documented.

## Filenames and slugs

- [ ] Sample posts use human slugs, not timestamps.
- [ ] Jekyll includes `_plugins/nodate.rb` and builds outside safe mode.
- [ ] Astro either documents human slugs or adds a `generateId()` that preserves the directory prefix.
- [ ] Eleventy either documents human slugs or adds a computed `permalink`.
- [ ] Zola accepts a quoted ISO date from LightCMS.
- [ ] mdBook has a front matter strip step or does not promise authoring.

## Front matter

- [ ] Every sample post has `title`, `description`, `date`, `draft`, and `tags`.
- [ ] Dates are quoted ISO 8601 UTC and do not shift by a day.
- [ ] `draft` is a boolean everywhere.
- [ ] `tags` is a YAML list, not a comma-separated string.
- [ ] No generator-only field appears in a template that does not use it.
- [ ] Zola does not ship TOML sample posts with `extra:` or `taxonomies:` blocks.
- [ ] Astro extends `docsSchema` for any field the template reads (`date`, `tags`, `image`).
- [ ] Jekyll uses `published: false` or a filter, not a promise that `draft: true` hides posts.

## Build and deploy

- [ ] `mise run build` succeeds from a fresh clone.
- [ ] The artifact path matches the generator's real output directory.
- [ ] GitHub Pages source is set to GitHub Actions, not a branch.
- [ ] `baseURL` / `base` / `pathPrefix` / `baseurl` include the project path on GitHub Pages.
- [ ] Assets load under the project path, not only at `/`.
- [ ] No generated output or `node_modules` is committed.

## OpenGraph and social metadata

- [ ] `og:title`, `og:description`, `og:type`, `og:url`, `og:image`, `og:image:alt`, `twitter:card`, and `canonical` are present.
- [ ] `og:url` and `og:image` are absolute and include the project path.
- [ ] A site-wide default preview image ships in the static folder.
- [ ] A post with `image:` overrides the default; a post without `image:` still gets a valid preview.
- [ ] Zola reads the top-level `image:` without an `extra:` block (or documents the adapter).
- [ ] Every `og:image` is a single line starting with `http` or `/`.

## Content authoring

- [ ] A LightCMS-created file with a human slug, quoted ISO date, `draft: false`, and tags builds and appears at the expected URL.
- [ ] `draft: true` hides a post in the generator that claims to honor it.
- [ ] Tag pages work only if the template configures them.
- [ ] A writer deleting a sample post does not break the build.

## Documentation

- [ ] The README states the stack, content path, front matter fields, build command, deploy target, and the one thing a writer must not change.
- [ ] The README documents the optional `image` field and its path style.
- [ ] The README documents the Slug field and the filename rule.
- [ ] The CI workflow matches the README's build command.

## Common findings

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Site is blank after deploy | Wrong artifact directory | Match the output directory table |
| CSS 404s only on GitHub Pages | Root-relative asset paths | Use the generator's base-aware URL helper |
| `og:image` 404s on deployed site | Root-relative `/images/...` or missing site origin | Use the generator's absolute, base-aware URL helper |
| Blank social card on new posts | No site-wide default OG image | Ship a default image and fall back to it when `image` is absent |
| Zola post `image:` is ignored | Zola drops unknown top-level keys; template reads `page.extra.image` | Read `image:` from raw Markdown, or put `image` under `extra` in native posts |
| Astro / Starlight `image` is undefined | Field is missing from the collection Zod schema | Add `image: z.string().optional()` to the schema |
| Hugo/Jekyll/Eleventy `image:` ignored | Wrong accessor (nested key or `page.image` in Eleventy) | Use `.Params.image`, `page.image`, or top-level `image` respectively |
| `og:image` contains a newline | On Zola, `regex_replace` did not match the whole file | End the regex with `.*\\z` so only the captured value remains |
| LightCMS post does not appear | Wrong collection folder, draft flag, or filename filter | Check the top-level collection and the generator's post reader |
| Post URL is a timestamp | Epoch slug left in place | Use a human slug; add a filename-independent rule if needed |
| Tag pages are empty | Generator expects a different taxonomy shape | Mirror `tags` at build time, or document that tag pages are unsupported |
| Jekyll silently skips posts | Default date-prefixed reader | Include `_plugins/nodate.rb` and build outside safe mode |
| Zola build fails on a date | Quoted/unquoted date mismatch in the pinned version | Test with LightCMS's exact YAML; normalize before build if needed |
| mdBook shows `---` and `title:` | YAML front matter rendered as Markdown | Add a strip step or do not use mdBook for LightCMS authoring |
| Draft still public | Generator does not honor `draft` | Implement a filter or move drafts out of the content root |
| CI passes but deploy is stale | Pages source is a branch, not Actions | Switch Pages to GitHub Actions and rerun |

## Handoff report

Report the stack, the content path LightCMS will show, the front matter contract, the build command, the deploy target, and the verification you ran. If something could not be verified, say what it was and why. Do not claim a template is finished because the files exist; claim it when the build and the rendered pages have been checked.