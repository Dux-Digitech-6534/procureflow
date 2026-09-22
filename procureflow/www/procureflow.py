from urllib.parse import quote

import frappe

no_cache = 1


def get_context(context):
	if frappe.session.user == "Guest":
		# Preserve the deep link (path + query) across the login round trip
		requested = (frappe.local.request.full_path or "/procureflow").rstrip("?")
		frappe.local.flags.redirect_location = "/login?redirect-to=" + quote(requested)
		raise frappe.Redirect

	context.csrf_token = frappe.sessions.get_csrf_token()
	context.no_cache = 1
	# The legacy mobile UI has no surviving source (see memory:
	# dux-sanskruti-procureflow-app) — only a frozen bundle at
	# public/mobile_legacy/, kept outside the desktop build's outDir so
	# `npm run build` never wipes it. Served for /procureflow/m and everything
	# under it; every other path gets the actively-built desktop SPA. See
	# frontend/scripts/copyHtml.mjs for the Jinja branch this flag drives.
	path = frappe.local.request.path or ""
	context.is_legacy_mobile = path == "/procureflow/m" or path.startswith("/procureflow/m/")
	return context
