import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

// Raven pattern: the built index.html becomes the Jinja-rendered SPA entry
// served by Frappe at /procureflow (so {{ csrf_token }} is substituted).
//
// The legacy mobile UI (served at /procureflow/m and everything under it) has
// no surviving source — only a frozen, hand-patched bundle kept outside this
// build's outDir at procureflow/public/mobile_legacy/. It can't be produced by
// this pipeline, so instead of letting each fresh desktop build's <script>/
// <link> tags silently replace it, wrap BOTH variants in a Jinja branch here
// and let www/procureflow.py's get_context() (context var `is_legacy_mobile`)
// pick the right one per request. See memory: dux-sanskruti-procureflow-app.
mkdirSync('../procureflow/www', { recursive: true });

let html = readFileSync('../procureflow/public/frontend/index.html', 'utf8');

const desktopTagPattern =
	/<script type="module" crossorigin src="[^"]+"><\/script>\s*<link rel="stylesheet" crossorigin href="[^"]+">/;
const match = html.match(desktopTagPattern);
if (!match) {
	throw new Error(
		"copyHtml.mjs: could not find vite's built <script>/<link> tags to wrap in the mobile/desktop " +
			"Jinja branch — vite's HTML output shape may have changed. Fix the regex above before shipping.",
	);
}

const desktopTags = match[0];
const mobileTags =
	'<script type="module" crossorigin src="/assets/procureflow/mobile_legacy/index.js"></script>\n' +
	'\t\t<link rel="stylesheet" crossorigin href="/assets/procureflow/mobile_legacy/index.css">';

html = html.replace(desktopTagPattern, `{% if is_legacy_mobile %}${mobileTags}{% else %}${desktopTags}{% endif %}`);

writeFileSync('../procureflow/www/procureflow.html', html, 'utf8');
console.log('copied built index.html -> procureflow/www/procureflow.html (with legacy-mobile Jinja branch)');
