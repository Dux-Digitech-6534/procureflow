"""Approval alerts: when a Material Request / Purchase Order starts waiting for
approval, notify exactly the people who can approve it — an in-app notification
(Notification Log, type "Alert", which Frappe never emails) plus a push to every
phone they have enabled notifications on (see web_push.py).

Recipients mirror the workflow's own rules:
  * Material Request -> "Pending Approval": that project's Project Wise MR Approver
    users who also hold the "Material Request Approval" role.
  * Purchase Order -> "Pending" (grand total above the approval limit): every
    enabled "PO Approver" (same audience as the "Approval Mail PO" email)."""

import frappe
from frappe.desk.doctype.notification_log.notification_log import enqueue_create_notification
from frappe.utils import fmt_money, get_fullname

from procureflow import web_push

APPROVALS_URL = "/procureflow/m/approvals"


def _never_block_save(fn):
	# An alert is a side effect: if it fails, log it — never roll back the user's save.
	def wrapper(doc, method=None):
		try:
			fn(doc, method)
		except Exception:
			frappe.log_error(title=f"ProcureFlow approval alert failed: {doc.doctype} {doc.name}")

	return wrapper


@_never_block_save
def material_request_on_update(doc, method=None):
	if doc.get("workflow_state") != "Pending Approval" or not doc.has_value_changed("workflow_state"):
		return
	project = doc.get("custom_select_project_") or doc.get("custom_project_name") or doc.get("project")
	mapped = (
		frappe.get_all("Project Wise MR Approver", filters={"project": project, "enabled": 1}, pluck="approver_user")
		if project
		else []
	)
	approvers = set(mapped) & set(_enabled_users_with_role("Material Request Approval"))
	_alert(doc, approvers, "Material Request", "मटेरियल रिक्वेस्ट", [project, doc.get("custom_category")])


@_never_block_save
def purchase_order_on_update(doc, method=None):
	if doc.get("workflow_state") != "Pending" or not doc.has_value_changed("workflow_state"):
		return
	amount = doc.get("rounded_total") or doc.get("grand_total")
	_alert(
		doc,
		set(_enabled_users_with_role("PO Approver")),
		"Purchase Order",
		"परचेज़ ऑर्डर",
		[doc.get("supplier_name") or doc.get("supplier"), doc.get("custom_project_name") or doc.get("project")],
		amount=fmt_money(amount, precision=0, currency="INR") if amount else None,
	)


def _enabled_users_with_role(role):
	users = frappe.get_all("Has Role", filters={"role": role, "parenttype": "User"}, pluck="parent")
	if not users:
		return []
	return frappe.get_all("User", filters={"name": ["in", users], "enabled": 1}, pluck="name")


def _alert(doc, approvers, label_en, label_hi, parts, amount=None):
	sender = frappe.session.user
	# Never alert the person who just sent it for approval, or system accounts.
	approvers = sorted(u for u in approvers if u and u not in (sender, "Administrator", "Guest"))
	if not approvers:
		return

	parts = [p for p in parts if p]
	hi_names = _hindi_names()
	sender_name = get_fullname(sender)
	detail_en = " · ".join([doc.name, *parts] + ([amount] if amount else []))
	detail_hi = " · ".join([doc.name, *[hi_names.get(p, p) for p in parts]] + ([amount] if amount else []))

	enqueue_create_notification(
		approvers,
		{
			"type": "Alert",
			"document_type": doc.doctype,
			"document_name": doc.name,
			"from_user": sender,
			"subject": f"Approval needed: {label_en} {detail_en} (sent by {sender_name})",
		},
	)
	web_push.enqueue_push(
		approvers,
		{
			"en": {
				"title": f"Approval needed · {label_en}",
				"body": f"{detail_en}\nSent by {sender_name}",
				"url": APPROVALS_URL,
				"tag": doc.name,
				"lang": "en",
			},
			"hi": {
				"title": f"अप्रूवल चाहिए · {label_hi}",
				"body": f"{detail_hi}\n{sender_name} ने भेजा",
				"url": APPROVALS_URL,
				"tag": doc.name,
				"lang": "hi",
			},
		},
	)


def _hindi_names():
	try:
		from procureflow.react_api import get_value_translations

		return get_value_translations("hi")
	except Exception:
		return {}
