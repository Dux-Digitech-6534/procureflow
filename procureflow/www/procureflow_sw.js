{% raw %}
/* ProcureFlow mobile service worker (served at /procureflow_sw.js, scope /procureflow/).
   Only shows push notifications and opens the app when one is tapped — it does not
   intercept or cache any page/API requests. Payloads come from procureflow/web_push.py. */
const ICON = "/assets/procureflow/pwa/icon-192.png";
const BADGE = "/assets/procureflow/pwa/badge-96.png";
const HOME = "/procureflow/m";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
	let data = {};
	try {
		data = event.data ? event.data.json() : {};
	} catch (e) {
		data = { body: event.data ? event.data.text() : "" };
	}
	const options = {
		body: data.body || "",
		icon: ICON,
		badge: BADGE,
		data: { url: data.url || HOME },
		lang: data.lang || undefined,
	};
	if (data.tag) {
		options.tag = data.tag;
		options.renotify = true;
	}
	event.waitUntil(self.registration.showNotification(data.title || "ProcureFlow", options));
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const target = new URL((event.notification.data && event.notification.data.url) || HOME, self.location.origin).href;
	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			for (const win of windows) {
				if (win.url.startsWith(self.location.origin + "/procureflow/")) {
					await win.focus();
					try {
						await win.navigate(target);
					} catch (e) {}
					return;
				}
			}
			await self.clients.openWindow(target);
		})()
	);
});
{% endraw %}
