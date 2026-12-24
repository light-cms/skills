#!/usr/bin/env node
/**
 * Tests for scripts/check-content.mjs using isolated fixture directories.
 *
 * Run: node --test scripts/check-content.test.mjs
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const checker = new URL("./check-content.mjs", import.meta.url).pathname;

async function withFixtures(files, args = []) {
	const dir = await mkdtemp(join(tmpdir(), "lightcms-check-"));
	try {
		for (const [name, content] of Object.entries(files)) {
			const path = join(dir, name);
			await mkdir(join(path, ".."), { recursive: true });
			await writeFile(path, content, "utf8");
		}
		return spawnSync(process.execPath, [checker, dir, ...args], {
			encoding: "utf8",
		});
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

const validPost = `---
title: First Post
description: What this starter includes.
date: "2026-01-10T00:00:00Z"
draft: false
tags:
- intro
---

Body text.
`;

test("accepts a LightCMS-shaped YAML post", async () => {
	const result = await withFixtures({
		"content/posts/first-post.md": validPost,
	});
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /OK: 0 warning\(s\)/);
});

test("rejects an epoch filename", async () => {
	const result = await withFixtures({
		"content/posts/1792167272.md": validPost,
	});
	assert.equal(result.status, 1);
	assert.match(result.stderr, /epoch slug/);
});

test("rejects a missing title or post description", async () => {
	const noTitle = validPost.replace(/title: First Post\n/, "");
	const result = await withFixtures({ "content/posts/first-post.md": noTitle });
	assert.equal(result.status, 1);
	assert.match(result.stderr, /missing title/);
});

test("rejects a string draft", async () => {
	const result = await withFixtures({
		"content/posts/first-post.md": validPost.replace(
			"draft: false",
			'draft: "false"',
		),
	});
	assert.equal(result.status, 1);
	assert.match(result.stderr, /draft must be a boolean/);
});

test("rejects impossible calendar dates even when shaped like ISO 8601", async () => {
	const result = await withFixtures({
		"content/posts/first-post.md": validPost.replace(
			"2026-01-10T00:00:00Z",
			"2026-02-30T00:00:00Z",
		),
	});
	assert.equal(result.status, 1);
	assert.match(result.stderr, /date is not ISO 8601/);
});

test("warns but does not fail on string tags", async () => {
	const result = await withFixtures({
		"content/posts/first-post.md": validPost.replace(
			"tags:\n- intro",
			"tags: intro, static-sites",
		),
	});
	assert.equal(result.status, 0);
	assert.match(result.stderr, /tags is not a list/);
});

test("accepts TOML front matter and reports it", async () => {
	const toml = `+++
title = "First Post"
description = "What this starter includes."
date = 2026-01-10T00:00:00Z
draft = false
tags = ["intro"]
+++

Body text.
`;
	const result = await withFixtures({ "content/posts/first-post.md": toml });
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /1 file\(s\) use TOML/);
});

test("warns on local or relative image paths", async () => {
	const result = await withFixtures({
		"content/posts/first-post.md": validPost.replace(
			"draft: false",
			'draft: false\nimage: "http://localhost/og.png"',
		),
	});
	assert.equal(result.status, 0);
	assert.match(result.stderr, /og:image must use the deployed origin/);
});

test("--allow-no-frontmatter permits mdBook chapters", async () => {
	const result = await withFixtures(
		{ "src/chapter_1.md": "# Chapter 1\n\nBody.\n" },
		["--allow-no-frontmatter"],
	);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stderr, /no front matter \(allowed\)/);
});
