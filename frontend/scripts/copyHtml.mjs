import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

// Raven pattern: the built index.html becomes the Jinja-rendered SPA entry
// served by Frappe at /procureflow (so {{ csrf_token }} is substituted).
//
// Some parts of this app have NO surviving source — only the original, frozen
// bundle kept outside this build's outDir at procureflow/public/legacy_bundle/
// still renders them: the mobile UI (/procureflow/m and everything under it)
// AND the desktop Dashboard/Reports pages (/procureflow/dashboard,
// /procureflow/reports) — `frontend/src` only ever covered material-requests/
// purchase-orders/approvals/receipts/payments/settings. This pipeline can't
// reproduce the missing ones, so instead of letting each fresh desktop build's
// <script>/<link> tags silently replace them, wrap BOTH variants in a Jinja
// branch here and let www/procureflow.py's get_context() (context var
// `is_legacy_bundle`) pick the right one per request, by path prefix. See
// memory: dux-sanskruti-procureflow-app.
mkdirSync('../procureflow/www', { recursive: true });

let html = readFileSync('../procureflow/public/frontend/index.html', 'utf8');

const desktopTagPattern =
	/<script type="module" crossorigin src="[^"]+"><\/script>\s*<link rel="stylesheet" crossorigin href="[^"]+">/;
const match = html.match(desktopTagPattern);
if (!match) {
	throw new Error(
		"copyHtml.mjs: could not find vite's built <script>/<link> tags to wrap in the legacy/desktop " +
			"Jinja branch — vite's HTML output shape may have changed. Fix the regex above before shipping.",
	);
}

const desktopTags = match[0];
// The legacy bundle's filename never changes, so bump LEGACY_VERSION whenever
// legacy_bundle/index.js or public/pwa/* is edited — otherwise phones keep a cached copy.
const LEGACY_VERSION = '20260928-perms-layout-b';
// Mobile pages (/procureflow/m/*, flag set in www/procureflow.py) are an installable
// app: manifest + pwa.js (service worker, push subscription, back-gesture helpers).
// pwa.js is a classic script so it runs before the module bundle.
const mobileAppTags =
	`{% if is_mobile_app %}<link rel="manifest" href="/assets/procureflow/pwa/manifest.json?v=${LEGACY_VERSION}">\n` +
	'\t\t<link rel="apple-touch-icon" href="/assets/procureflow/pwa/icon-192.png">\n' +
	`\t\t<script src="/assets/procureflow/pwa/pwa.js?v=${LEGACY_VERSION}"></script>\n\t\t{% endif %}`;
// mobile-fixes.css must load AFTER the legacy CSS so its layout fixes win.
const legacyTags =
	mobileAppTags +
	`<script type="module" crossorigin src="/assets/procureflow/legacy_bundle/index.js?v=${LEGACY_VERSION}"></script>\n` +
	'\t\t<link rel="stylesheet" crossorigin href="/assets/procureflow/legacy_bundle/index.css">' +
	`{% if is_mobile_app %}\n\t\t<link rel="stylesheet" href="/assets/procureflow/pwa/mobile-fixes.css?v=${LEGACY_VERSION}">{% endif %}`;

html = html.replace(desktopTagPattern, `{% if is_legacy_bundle %}${legacyTags}{% else %}${desktopTags}{% endif %}`);

writeFileSync('../procureflow/www/procureflow.html', html, 'utf8');
console.log('copied built index.html -> procureflow/www/procureflow.html (with legacy-bundle Jinja branch)');
