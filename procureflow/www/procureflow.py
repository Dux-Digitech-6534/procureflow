from urllib.parse import quote

import frappe

no_cache = 1

# Paths with NO surviving frontend source (see memory: dux-sanskruti-procureflow-app)
# — only the original, frozen bundle at public/legacy_bundle/ still renders them.
# `frontend/src` currently only covers material-requests/purchase-orders/approvals/
# receipts/payments/settings; the mobile UI (/m/*) AND the desktop Dashboard/Reports
# pages were built at some point but never committed, so a normal `npm run build`
# from today's source can't reproduce them. Route these specific paths to the
# preserved bundle instead of the actively-built one; every other path gets the
# real, actively-built desktop SPA. See frontend/scripts/copyHtml.mjs for the
# Jinja branch this flag drives.
_LEGACY_PATH_PREFIXES = (
	"/procureflow/m",
	"/procureflow/dashboard",
	"/procureflow/reports",
)


def get_context(context):
	if frappe.session.user == "Guest":
		# Preserve the deep link (path + query) across the login round trip
		requested = (frappe.local.request.full_path or "/procureflow").rstrip("?")
		frappe.local.flags.redirect_location = "/login?redirect-to=" + quote(requested)
		raise frappe.Redirect

	context.csrf_token = frappe.sessions.get_csrf_token()
	context.no_cache = 1
	path = frappe.local.request.path or ""
	context.is_legacy_bundle = any(
		path == prefix or path.startswith(prefix + "/") for prefix in _LEGACY_PATH_PREFIXES
	)
	# Mobile pages also get the installable-app manifest + public/pwa/pwa.js
	# (service worker, push subscription, back-gesture helpers).
	context.is_mobile_app = path == "/procureflow/m" or path.startswith("/procureflow/m/")
	return context
