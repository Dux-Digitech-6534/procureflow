/* ProcureFlow mobile helper — loaded as a classic script BEFORE the app bundle,
   on /procureflow/m pages only. It does not modify app code. It:
   1. seeds history so the phone's back gesture on a deep-linked screen goes Home,
   2. makes the back gesture close an open bottom sheet instead of leaving the screen,
   3. registers the service worker and keeps this phone's push subscription in sync,
   4. shows "Install app" / "Turn on approval alerts" cards on the Home screen. */
(function () {
	"use strict";
	var HOME = "/procureflow/m";
	var SHEET = ".mscope-sheet-overlay";
	var DAY = 864e5;

	function isHi() {
		try {
			return localStorage.getItem("pf:m:lang") === "hi";
		} catch (e) {
			return false;
		}
	}
	function isHome() {
		return location.pathname.replace(/\/+$/, "") === HOME;
	}
	function leaving() {
		// set by the app bundle while it pops a finished form off the history stack
		return Date.now() - (window.__pfLeaving || 0) < 2000;
	}

	/* 1. History seed — a screen opened directly (notification tap, bookmark) gets
	   Home underneath it. React Router keeps its index in history.state.idx. */
	try {
		var st0 = history.state;
		if (!isHome() && location.pathname.indexOf(HOME + "/") === 0 && !(st0 && typeof st0.idx === "number")) {
			var target = location.pathname + location.search + location.hash;
			history.replaceState({ usr: null, key: "pfhome", idx: 0 }, "", HOME);
			history.pushState({ usr: null, key: "pfseed", idx: 1 }, "", target);
		}
	} catch (e) {}

	/* 2. Bottom sheets: each open sheet gets its own history entry (same URL, same
	   React Router idx), so "back" closes the sheet. Registered before the app's own
	   popstate listeners, so a sheet-closing back never reaches the router. */
	var sheetEntries = 0;
	var ignorePops = 0;
	function openSheets() {
		return document.querySelectorAll(SHEET);
	}
	window.addEventListener("popstate", function (e) {
		if (ignorePops > 0) {
			ignorePops--;
			e.stopImmediatePropagation();
			return;
		}
		if (leaving()) {
			sheetEntries = 0;
			return;
		}
		var open = openSheets();
		if (sheetEntries > 0 && open.length) {
			sheetEntries--;
			e.stopImmediatePropagation();
			open[open.length - 1].dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
			return;
		}
		sheetEntries = 0;
		var st = history.state;
		if (st && st.pfSheet && !open.length) {
			// landed on a leftover sheet entry (its sheet is gone): step over it silently
			setTimeout(function () {
				ignorePops++;
				history.back();
			}, 0);
		}
	});
	function syncSheets() {
		var n = openSheets().length;
		if (leaving()) {
			sheetEntries = Math.min(sheetEntries, n);
			return;
		}
		while (sheetEntries < n) {
			var cur = history.state || {};
			history.pushState(Object.assign({}, cur, { pfSheet: 1, pfExtra: (cur.pfExtra || 0) + 1 }), "");
			sheetEntries++;
		}
		while (sheetEntries > n) {
			sheetEntries--;
			if (history.state && history.state.pfSheet) {
				ignorePops++;
				history.back();
			}
		}
	}

	/* 3. Service worker + push subscription */
	var swOK = "serviceWorker" in navigator;
	var pushOK = swOK && "PushManager" in window && "Notification" in window;
	function currentUser() {
		var m = document.cookie.match(/(?:^|;\s*)user_id=([^;]*)/);
		var u = m ? decodeURIComponent(m[1]) : "";
		return u && u !== "Guest" ? u : "";
	}
	function api(method, body) {
		var opts =
			body === undefined
				? { credentials: "same-origin", headers: { Accept: "application/json" } }
				: {
						method: "POST",
						credentials: "same-origin",
						headers: {
							"Content-Type": "application/json",
							Accept: "application/json",
							"X-Frappe-CSRF-Token": window.csrf_token || "",
						},
						body: JSON.stringify(body),
				  };
		return fetch("/api/method/" + method, opts)
			.then(function (r) {
				if (!r.ok) throw new Error("HTTP " + r.status);
				return r.json();
			})
			.then(function (j) {
				return j.message;
			});
	}
	function keyBytes(b64u) {
		var s = b64u.replace(/-/g, "+").replace(/_/g, "/");
		s += "===".slice((s.length + 3) % 4);
		var raw = atob(s);
		var out = new Uint8Array(raw.length);
		for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
		return out;
	}
	function sameKey(buf, key) {
		if (!buf) return false;
		var a = new Uint8Array(buf);
		if (a.length !== key.length) return false;
		for (var i = 0; i < a.length; i++) if (a[i] !== key[i]) return false;
		return true;
	}
	var registration = swOK
		? navigator.serviceWorker.register("/procureflow_sw.js", { scope: "/procureflow/" }).catch(function () {
				return null;
		  })
		: Promise.resolve(null);

	function syncSubscription() {
		if (!pushOK || Notification.permission !== "granted" || !currentUser()) return Promise.resolve(null);
		return registration
			.then(function (reg) {
				if (!reg) return null;
				return navigator.serviceWorker.ready.then(function (ready) {
					return api("procureflow.web_push.get_public_key").then(function (m) {
						var key = keyBytes(m.public_key);
						return ready.pushManager.getSubscription().then(function (sub) {
							if (sub && sameKey(sub.options && sub.options.applicationServerKey, key)) return sub;
							var drop = sub ? sub.unsubscribe().catch(function () {}) : Promise.resolve();
							return drop.then(function () {
								return ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
							});
						});
					});
				});
			})
			.then(function (sub) {
				if (!sub) return null;
				var lang = isHi() ? "hi" : "en";
				var stamp = currentUser() + "|" + sub.endpoint + "|" + lang;
				var last = {};
				try {
					last = JSON.parse(localStorage.getItem("pf_push_sync") || "{}");
				} catch (e) {}
				if (last.stamp === stamp && Date.now() - (last.at || 0) < DAY) return sub;
				return api("procureflow.web_push.save_subscription", { subscription: sub.toJSON(), lang: lang }).then(function () {
					try {
						localStorage.setItem("pf_push_sync", JSON.stringify({ stamp: stamp, at: Date.now() }));
					} catch (e) {}
					return sub;
				});
			})
			.catch(function () {
				return null;
			});
	}

	/* 4. Home-screen cards */
	var TEXT = {
		en: {
			installT: "Install the ProcureFlow app",
			installM: "Open it from your home screen and get approval alerts on this phone.",
			install: "Install",
			notifT: "Turn on approval alerts",
			notifM: "Get a notification on this phone when something is waiting for your approval.",
			allow: "Turn on",
			later: "Later",
		},
		hi: {
			installT: "ProcureFlow ऐप इंस्टॉल करें",
			installM: "होम स्क्रीन से खोलें और अप्रूवल अलर्ट इसी फ़ोन पर पाएँ।",
			install: "इंस्टॉल करें",
			notifT: "अप्रूवल अलर्ट चालू करें",
			notifM: "जब कुछ आपके अप्रूवल के लिए आएगा, इस फ़ोन पर नोटिफिकेशन मिलेगा।",
			allow: "चालू करें",
			later: "बाद में",
		},
	};
	var installPrompt = null;
	var card = null;
	function standalone() {
		return (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
	}
	function snoozed(k) {
		try {
			return Date.now() < Number(localStorage.getItem(k) || 0);
		} catch (e) {
			return false;
		}
	}
	function snooze(k) {
		try {
			localStorage.setItem(k, String(Date.now() + 3 * DAY));
		} catch (e) {}
	}
	function wantedCard() {
		if (!document.body || !isHome() || !currentUser() || openSheets().length) return null;
		if (installPrompt && !standalone() && !snoozed("pf_install_snooze")) return "install";
		if (pushOK && Notification.permission === "default" && !snoozed("pf_notif_snooze")) return "notif";
		return null;
	}
	function render() {
		var kind = wantedCard();
		var lang = isHi() ? "hi" : "en";
		if (card && (!kind || card.getAttribute("data-kind") !== kind || card.getAttribute("data-lang") !== lang)) {
			card.remove();
			card = null;
		}
		// lets mobile-fixes.css add room below the Home content while a card is up
		document.documentElement.classList.toggle("pf-has-card", !!kind);
		if (!kind || card) return;
		var t = TEXT[lang];
		card = document.createElement("div");
		card.className = "pf-pwa-card";
		card.setAttribute("data-kind", kind);
		card.setAttribute("data-lang", lang);
		card.innerHTML =
			'<div class="pf-pwa-t"></div><div class="pf-pwa-m"></div>' +
			'<div class="pf-pwa-b"><button type="button" class="pf-pwa-later"></button><button type="button" class="pf-pwa-go"></button></div>';
		card.querySelector(".pf-pwa-t").textContent = kind === "install" ? t.installT : t.notifT;
		card.querySelector(".pf-pwa-m").textContent = kind === "install" ? t.installM : t.notifM;
		card.querySelector(".pf-pwa-later").textContent = t.later;
		card.querySelector(".pf-pwa-go").textContent = kind === "install" ? t.install : t.allow;
		card.querySelector(".pf-pwa-later").onclick = function () {
			snooze(kind === "install" ? "pf_install_snooze" : "pf_notif_snooze");
			render();
		};
		card.querySelector(".pf-pwa-go").onclick = function () {
			if (kind === "install") {
				var p = installPrompt;
				installPrompt = null;
				if (p) p.prompt();
				render();
				return;
			}
			Notification.requestPermission().then(function (perm) {
				if (perm === "granted") syncSubscription();
				render();
			});
		};
		document.body.appendChild(card);
	}
	var css =
		".pf-pwa-card{position:fixed;left:12px;right:12px;bottom:calc(70px + env(safe-area-inset-bottom));z-index:60;" +
		"max-width:560px;margin:0 auto;padding:14px 16px;border-radius:16px;background:var(--surface-1,#fff);color:var(--fg-1,#0f1320);" +
		"border:1px solid var(--hairline,#e4e6ee);box-shadow:0 12px 32px rgba(10,13,19,.18);font-family:var(--font-ui,system-ui,sans-serif)}" +
		".pf-pwa-t{font-size:15px;font-weight:700;margin-bottom:4px}.pf-pwa-m{font-size:13px;line-height:1.4;color:var(--fg-3,#5b6275)}" +
		".pf-pwa-b{display:flex;gap:10px;margin-top:12px}.pf-pwa-b button{flex:1;min-height:42px;border-radius:12px;font:inherit;font-size:14px;font-weight:650;cursor:pointer}" +
		".pf-pwa-later{background:transparent;border:1px solid var(--hairline,#e4e6ee);color:var(--fg-2,#2a3142)}" +
		".pf-pwa-go{background:var(--iris,#5c4de6);border:1px solid var(--iris,#5c4de6);color:#fff}";

	// Re-check the cards on every in-app navigation (React Router uses pushState/replaceState).
	var queued = false;
	function schedule() {
		if (queued) return;
		queued = true;
		setTimeout(function () {
			queued = false;
			render();
		}, 50);
	}
	["pushState", "replaceState"].forEach(function (name) {
		var orig = history[name];
		history[name] = function () {
			var r = orig.apply(this, arguments);
			schedule();
			return r;
		};
	});
	window.addEventListener("popstate", schedule);
	window.addEventListener("beforeinstallprompt", function (e) {
		e.preventDefault();
		installPrompt = e;
		schedule();
	});
	window.addEventListener("appinstalled", function () {
		installPrompt = null;
		schedule();
	});

	document.addEventListener("DOMContentLoaded", function () {
		var style = document.createElement("style");
		style.textContent = css;
		document.head.appendChild(style);
		new MutationObserver(function () {
			syncSheets();
			schedule();
		}).observe(document.body, { childList: true, subtree: true });
		syncSubscription();
		schedule();
	});
})();
