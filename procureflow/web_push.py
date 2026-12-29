"""Standard Web Push for the ProcureFlow mobile app (RFC 8030 / 8291 / 8292).

The installed ProcureFlow app (Chrome) subscribes each phone; this module
encrypts every message for that subscription (aes128gcm) and signs a VAPID JWT,
so no Firebase project or third-party push library is involved. The VAPID key
lives in site_config.json as `procureflow_vapid_private_key` (raw P-256 scalar,
base64url) — rotating it invalidates every existing subscription."""

import base64
import hashlib
import json
import os
import struct
import time
from urllib.parse import urlparse

import frappe
import jwt
import requests
from cryptography.hazmat.primitives import hashes, hmac, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from frappe import _
from frappe.utils import now_datetime

SUBSCRIPTION_DOCTYPE = "Procureflow Push Subscription"
# Only real browser push services may be registered — the server POSTs to this
# URL, so an arbitrary endpoint would let a user aim server requests anywhere.
PUSH_HOST_SUFFIXES = (
	"fcm.googleapis.com",
	"android.googleapis.com",
	"push.services.mozilla.com",
	"notify.windows.com",
	"push.apple.com",
)
MAX_FAILURES = 10
RECORD_SIZE = 4096


def _b64u(data: bytes) -> str:
	return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _b64u_dec(text: str) -> bytes:
	text = (text or "").strip()
	return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _hmac(key: bytes, data: bytes) -> bytes:
	h = hmac.HMAC(key, hashes.SHA256())
	h.update(data)
	return h.finalize()


def _hkdf(salt: bytes, ikm: bytes, info: bytes, length: int) -> bytes:
	# RFC 5869 extract + a single expand block (every length used here is <= 32)
	return _hmac(_hmac(salt, ikm), info + b"\x01")[:length]


def _raw_public(key) -> bytes:
	return key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def encrypt(plaintext: bytes, ua_public_b64u: str, auth_b64u: str, salt: bytes | None = None, as_private=None) -> bytes:
	"""RFC 8291 aes128gcm message body for one subscription (salt/as_private only for tests)."""
	ua_public = _b64u_dec(ua_public_b64u)
	auth_secret = _b64u_dec(auth_b64u)
	as_private = as_private or ec.generate_private_key(ec.SECP256R1())
	as_public = _raw_public(as_private.public_key())
	ecdh_secret = as_private.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_public))
	ikm = _hkdf(auth_secret, ecdh_secret, b"WebPush: info\x00" + ua_public + as_public, 32)
	salt = salt or os.urandom(16)
	cek = _hkdf(salt, ikm, b"Content-Encoding: aes128gcm\x00", 16)
	nonce = _hkdf(salt, ikm, b"Content-Encoding: nonce\x00", 12)
	ciphertext = AESGCM(cek).encrypt(nonce, plaintext + b"\x02", None)
	return salt + struct.pack("!I", RECORD_SIZE) + bytes([len(as_public)]) + as_public + ciphertext


def _vapid_private_key():
	raw = frappe.conf.get("procureflow_vapid_private_key")
	if not raw:
		frappe.throw(_("Push notifications are not configured on this site."))
	return ec.derive_private_key(int.from_bytes(_b64u_dec(raw), "big"), ec.SECP256R1())


def public_key() -> str:
	return _b64u(_raw_public(_vapid_private_key().public_key()))


def _vapid_authorization(endpoint: str) -> str:
	url = urlparse(endpoint)
	claims = {
		"aud": f"{url.scheme}://{url.netloc}",
		"exp": int(time.time()) + 12 * 3600,
		"sub": frappe.conf.get("procureflow_vapid_subject") or frappe.utils.get_url(),
	}
	token = jwt.encode(claims, _vapid_private_key(), algorithm="ES256")
	return f"vapid t={token}, k={public_key()}"


def _validate_endpoint(endpoint: str):
	url = urlparse(endpoint or "")
	host = (url.hostname or "").lower()
	if url.scheme != "https" or not any(host == s or host.endswith("." + s) for s in PUSH_HOST_SUFFIXES):
		frappe.throw(_("Unsupported push service."))


def send(subscription, payload: dict, ttl: int = 86400, urgency: str = "high"):
	"""POST one encrypted message. Returns (status_code, response_text)."""
	body = encrypt(json.dumps(payload, ensure_ascii=False).encode(), subscription.p256dh, subscription.auth)
	response = requests.post(
		subscription.endpoint,
		data=body,
		headers={
			"TTL": str(ttl),
			"Urgency": urgency,
			"Content-Encoding": "aes128gcm",
			"Content-Type": "application/octet-stream",
			"Authorization": _vapid_authorization(subscription.endpoint),
		},
		timeout=10,
	)
	return response.status_code, (response.text or "")[:300]


@frappe.whitelist()
def get_public_key():
	return {"public_key": public_key()}


@frappe.whitelist(methods=["POST"])
def save_subscription(subscription, lang="en"):
	"""Register (or refresh) this phone's push subscription for the logged-in user."""
	if frappe.session.user == "Guest":
		frappe.throw(_("Please log in first."), frappe.PermissionError)
	sub = frappe.parse_json(subscription) if isinstance(subscription, str) else (subscription or {})
	endpoint = (sub.get("endpoint") or "").strip()
	keys = sub.get("keys") or {}
	p256dh, auth = (keys.get("p256dh") or "").strip(), (keys.get("auth") or "").strip()
	_validate_endpoint(endpoint)
	try:
		valid_keys = len(_b64u_dec(p256dh)) == 65 and _b64u_dec(p256dh)[0] == 4 and len(_b64u_dec(auth)) == 16
	except Exception:
		valid_keys = False
	if not valid_keys:
		frappe.throw(_("Invalid push subscription."))

	values = {
		"user": frappe.session.user,
		"enabled": 1,
		"lang": "hi" if lang == "hi" else "en",
		"endpoint": endpoint,
		"p256dh": p256dh,
		"auth": auth,
		"failure_count": 0,
		"last_error": None,
		"user_agent": (frappe.get_request_header("User-Agent") or "")[:300],
	}
	endpoint_hash = hashlib.sha256(endpoint.encode()).hexdigest()
	name = frappe.db.get_value(SUBSCRIPTION_DOCTYPE, {"endpoint_hash": endpoint_hash})
	# A phone that changes hands (another user logs in) moves to the new user.
	doc = frappe.get_doc(SUBSCRIPTION_DOCTYPE, name) if name else frappe.new_doc(SUBSCRIPTION_DOCTYPE)
	doc.update(values)
	doc.endpoint_hash = endpoint_hash
	doc.save(ignore_permissions=True)
	return {"ok": True}


@frappe.whitelist(methods=["POST"])
def delete_subscription(endpoint):
	name = frappe.db.get_value(
		SUBSCRIPTION_DOCTYPE,
		{"endpoint_hash": hashlib.sha256((endpoint or "").strip().encode()).hexdigest(), "user": frappe.session.user},
	)
	if name:
		frappe.delete_doc(SUBSCRIPTION_DOCTYPE, name, ignore_permissions=True)
	return {"ok": True}


def enqueue_push(users, payloads: dict):
	"""Queue delivery to every enabled phone of `users`; payloads = {"en": {...}, "hi": {...}}."""
	users = sorted(set(users or []))
	if users:
		frappe.enqueue("procureflow.web_push.deliver", queue="short", users=users, payloads=payloads, enqueue_after_commit=True)


def deliver(users, payloads):
	subscriptions = frappe.get_all(
		SUBSCRIPTION_DOCTYPE,
		filters={"user": ["in", users], "enabled": 1},
		fields=["name", "endpoint", "p256dh", "auth", "lang", "failure_count"],
	)
	for sub in subscriptions:
		payload = payloads.get(sub.lang) or payloads.get("en")
		try:
			status, text = send(sub, payload)
		except Exception as e:
			status, text = None, repr(e)[:300]
		if status in (200, 201, 202):
			frappe.db.set_value(SUBSCRIPTION_DOCTYPE, sub.name, {"last_success": now_datetime(), "failure_count": 0, "last_error": None}, update_modified=False)
		elif status in (404, 410):
			# the browser dropped this subscription (app uninstalled / permission revoked)
			frappe.delete_doc(SUBSCRIPTION_DOCTYPE, sub.name, ignore_permissions=True)
		else:
			failures = (sub.failure_count or 0) + 1
			frappe.db.set_value(
				SUBSCRIPTION_DOCTYPE,
				sub.name,
				{"failure_count": failures, "last_error": f"{status}: {text}", "enabled": 0 if failures >= MAX_FAILURES else 1},
				update_modified=False,
			)
