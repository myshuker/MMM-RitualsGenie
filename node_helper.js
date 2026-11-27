/* MMM-RitualsGenie node_helper: reads the on/off state of Rituals Perfume Genie diffusers.
 * Unofficial: uses the same cloud API as the Rituals app (see README warning). */
const NodeHelper = require("node_helper");
const fs = require("fs");
const path = require("path");

const API = "https://rituals.apiv2.sense-company.com/apiv2/";
const UA = "MMM-RitualsGenie";
const MAX_EVENTS = 50;

const api = {
	async req(uri, opts = {}) {
		const headers = { Accept: "application/json", "User-Agent": UA };
		if (opts.token) headers.Authorization = opts.token;
		if (opts.body) headers["Content-Type"] = "application/json";
		const res = await fetch(API + uri, {
			method: opts.method || "GET",
			redirect: "manual", // a redirect would carry the password along
			headers,
			body: opts.body ? JSON.stringify(opts.body) : undefined,
			signal: AbortSignal.timeout(15000)
		});
		const text = await res.text();
		let json = null;
		try { json = text ? JSON.parse(text) : null; } catch (e) { /* not json */ }
		return { status: res.status, json, text, retryAfter: parseInt(res.headers.get("retry-after"), 10) || 0 };
	}
};

function tokenExpired(token) {
	try {
		const p = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
		return Date.now() > (p.exp - 60) * 1000;
	} catch (e) { return false; }
}

module.exports = NodeHelper.create({
	start() {
		this.config = null;
		this.token = null;
		this.blockedUntil = 0; // rate limit / lockout back-off
		this.authFailed = false; // wrong password: stop, every try counts towards a lockout
		this.dir = __dirname;
		this.statePath = path.join(this.dir, "state.json");
		this.state = { devices: {}, events: [] };
		try { this.state = Object.assign(this.state, JSON.parse(fs.readFileSync(this.statePath, "utf8"))); } catch (e) { /* first run */ }
		this.last = null;
		this.timer = null;
		this.sensorCache = {};
		this.sensorEvery = 30 * 60 * 1000;
	},

	socketNotificationReceived(n, payload) {
		if (n !== "RITUALS_CONFIG") return;
		if (this.config) { // another browser connected
			if (this.last) this.sendSocketNotification("RITUALS_DATA", this.last);
			return;
		}
		this.config = payload;
		this.sensorEvery = Math.max(600, payload.sensorInterval || 1800) * 1000;
		let acc = {};
		try { acc = JSON.parse(fs.readFileSync(path.join(this.dir, "account.json"), "utf8")); } catch (e) { /* optional */ }
		this.email = acc.email || payload.email;
		this.password = acc.password || payload.password;
		if (!this.email || !this.password) {
			this.publish("Add your Rituals login to account.json (see README).");
			return;
		}
		this.poll();
	},

	log(m) { console.log("MMM-RitualsGenie: " + m); },

	async login() {
		if (this.token && !tokenExpired(this.token)) return this.token;
		const r = await api.req("account/token", { method: "POST", body: { email: this.email, password: this.password } });
		if (r.status === 429 || /too many login attempts/i.test(r.text || "")) {
			const m = /(\d+)\s*seconds/i.exec(r.text || "");
			const wait = (m ? parseInt(m[1], 10) : r.retryAfter || 1800) + 5;
			this.blockedUntil = Date.now() + wait * 1000;
			throw Object.assign(new Error("Rituals says too many logins, waiting " + Math.ceil(wait / 60) + " min"), { soft: true });
		}
		if (r.json && typeof r.json.success === "string") { this.token = r.json.success; return this.token; }
		if (r.status === 400 || r.status === 401 || r.status === 422 || (r.json && r.json.success === false)) {
			this.authFailed = true;
			throw new Error("Rituals login failed: check e-mail and password in account.json, then restart the mirror");
		}
		throw Object.assign(new Error("Unexpected login answer from Rituals (HTTP " + r.status + ")"), { soft: true });
	},

	async fetchHubs() {
		for (let attempt = 0; attempt < 2; attempt++) {
			const token = await this.login();
			const r = await api.req("account/hubs", { token });
			if (r.status === 401 && attempt === 0) { this.token = null; continue; }
			if (r.status === 429) {
				this.blockedUntil = Date.now() + ((r.retryAfter || 900) + 5) * 1000;
				throw Object.assign(new Error("Rituals rate limit, waiting"), { soft: true });
			}
			if (r.status >= 300 || !Array.isArray(r.json)) throw Object.assign(new Error("Rituals answered HTTP " + r.status), { soft: true });
			return r.json;
		}
		throw Object.assign(new Error("Rituals rejected the token"), { soft: true });
	},

	// Wi-Fi, cartridge and fill level are one request each, so they are read rarely (sensorInterval).
	async refreshSensors(hubs) {
		const wanted = { wific: "wifi", fillc: "fill", rfidc: "perfume" };
		for (const h of hubs) {
			const id = h.hublot || h.hash;
			const c = this.sensorCache[id];
			if (!id || !h.hash || (c && Date.now() - c.at < this.sensorEvery)) continue;
			const entry = { at: Date.now() };
			for (const key of Object.keys(wanted)) {
				if (h.sensors && h.sensors[key] === false) continue;
				if (Date.now() < this.blockedUntil) break;
				try {
					const token = await this.login();
					const r = await api.req("hubs/" + encodeURIComponent(h.hash) + "/sensors/" + key, { token });
					if (r.status === 429) { this.blockedUntil = Date.now() + ((r.retryAfter || 900) + 5) * 1000; break; }
					if (r.status < 300 && r.json && typeof r.json === "object") entry[wanted[key]] = { title: r.json.title || null, raw: r.json.raw === undefined ? null : String(r.json.raw) };
				} catch (e) { this.log("sensor " + key + ": " + e.message); }
			}
			// keep older readings for sensors that failed this time
			this.sensorCache[id] = Object.assign({}, c, entry);
		}
	},

	// Compare the new readings with what we saw before and record on/off changes.
	apply(hubs, now) {
		const out = [];
		for (const h of hubs) {
			const av = h.attributeValues || {};
			const id = h.hublot || h.hash;
			if (!id) continue;
			const on = av.fanc === "1" ? true : av.fanc === "0" ? false : null;
			const name = av.roomnamec || "Genie";
			const prev = this.state.devices[id];
			if (on !== null && (!prev || prev.on !== on)) {
				// the first sighting only starts the clock, it is not an event
				if (prev) this.state.events.unshift({ id, name, on, at: now });
				this.state.devices[id] = { on, since: now, name };
			} else if (prev) prev.name = name;
			const d = this.state.devices[id] || { on: null, since: null, name };
			const nf = h.nextFanChange;
			const sc = this.sensorCache[id] || {};
			const speed = parseInt(av.speedc, 10);
			const fillRaw = sc.fill && sc.fill.raw === "-1" ? null : sc.fill;
			out.push({
				id, name, on: d.on, since: d.since,
				speed: speed >= 1 && speed <= 3 ? speed : null,
				wifi: sc.wifi || null, fill: fillRaw || null, perfume: sc.perfume && sc.perfume.raw !== "0" ? sc.perfume : null,
				online: h.status === 1 ? true : h.status === 0 ? false : null,
				next: nf && nf.nextStateChangeTime ? { at: nf.nextStateChangeTime, on: String(nf.nextStateChangeValue) === "1" } : null
			});
		}
		this.state.events = this.state.events.slice(0, MAX_EVENTS);
		try { fs.writeFileSync(this.statePath, JSON.stringify(this.state)); } catch (e) { this.log("cannot write state: " + e.message); }
		return out;
	},

	publish(error, devices) {
		this.last = { devices: devices || (this.last && this.last.devices) || [], events: this.state.events, error: error || null, updated: Date.now() };
		this.sendSocketNotification("RITUALS_DATA", this.last);
	},

	async poll() {
		let wait = Math.max(120, this.config.updateInterval || 300) * 1000; // Rituals allows ~30 requests/hour
		if (this.authFailed) { this.publish("Rituals login failed: check account.json and restart."); return; }
		try {
			if (Date.now() < this.blockedUntil) throw Object.assign(new Error("Waiting for Rituals rate limit to end"), { soft: true, quiet: true });
			const hubs = await this.fetchHubs();
			await this.refreshSensors(hubs);
			this.publish(null, this.apply(hubs, Date.now()));
		} catch (e) {
			if (!e.quiet) this.log(e.message);
			this.publish(e.message);
			if (this.authFailed) return;
			if (Date.now() < this.blockedUntil) wait = Math.max(wait, this.blockedUntil - Date.now() + 1000);
		}
		this.timer = setTimeout(() => this.poll(), wait);
	}
});

module.exports._test = { tokenExpired, api };
