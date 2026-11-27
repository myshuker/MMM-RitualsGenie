/* MMM-RitualsGenie - shows when your Rituals Perfume Genie diffuser turns on / off */
Module.register("MMM-RitualsGenie", {
	defaults: {
		header: "Rituals Genie",
		updateInterval: 300, // seconds, minimum 120 (Rituals allows about 30 requests per hour)
		email: "", // better: account.json in the module folder, see README
		password: "",
		sensorInterval: 1800, // seconds between Wi-Fi / cartridge / fill-level reads (minimum 600)
		showHistory: 3, // number of recent on/off events (0 = none)
		showNext: true, // next scheduled change, if you use schedules in the app
		timeFormat: "HH:mm",
		colorOn: "#4caf50",
		colorOff: "#9e9e9e",
		colorError: "#f44336"
	},

	getStyles() { return ["MMM-RitualsGenie.css", "font-awesome.css"]; },

	start() {
		this.data_ = null;
		this.sendSocketNotification("RITUALS_CONFIG", this.config);
		setInterval(() => this.updateDom(), 30 * 1000);
	},

	socketNotificationReceived(n, p) {
		if (n === "RITUALS_DATA") { this.data_ = p; this.updateDom(300); }
	},

	getHeader() { return this.config.header; },

	hhmm(ms) { return moment(ms).format(this.config.timeFormat); },

	ago(ms) {
		const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
		return m < 60 ? m + " m" : Math.floor(m / 60) + " h " + (m % 60) + " m";
	},

	// "10:15" today, "Thu 10:15" on other days
	when(ms) {
		return moment(ms).isSame(moment(), "day") ? this.hhmm(ms) : moment(ms).format("ddd " + this.config.timeFormat);
	},

	row(cls, html) {
		const d = document.createElement("div");
		d.className = cls;
		d.innerHTML = html;
		return d;
	},

	esc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c])); },

	dur(ms) {
		const m = Math.max(0, Math.round(ms / 60000));
		return m < 60 ? m + " min" : Math.floor(m / 60) + "h " + (m % 60) + " min";
	},

	// RSSI (dBm) -> 0..3 bars
	wifiLevel(w) {
		const r = parseInt(w && w.raw, 10);
		if (isNaN(r)) return /low|weak/i.test((w && w.title) || "") ? 1 : 3;
		return r > -60 ? 3 : r > -70 ? 2 : r > -80 ? 1 : 0;
	},

	bars(n) {
		let h = "<svg class=\"rg-bars\" viewBox=\"0 0 30 24\">";
		[8, 15, 22].forEach((bh, i) => { h += `<rect x="${i * 10}" y="${24 - bh}" width="7" height="${bh}" rx="2" opacity="${i < n ? 1 : 0.25}"/>`; });
		return h + "</svg>";
	},

	tile(cls, inner, label) {
		return `<div class="rg-tile ${cls}"><div class="rg-ticon">${inner}</div>${label ? `<div class="rg-tlabel">${label}</div>` : ""}</div>`;
	},

	getDom() {
		const c = this.config;
		const w = document.createElement("div");
		w.className = "rg small";
		const d = this.data_;
		if (!d) { w.appendChild(this.row("dimmed light", "Loading…")); return w; }

		d.devices.forEach(dev => {
			const on = dev.on === true;
			const color = on ? c.colorOn : c.colorOff;
			const speedName = ["", "LOW", "MEDIUM", "HIGH"][dev.speed || 0];
			const wl = dev.wifi ? this.wifiLevel(dev.wifi) : null;
			const card = document.createElement("div");
			card.className = "rg-card";
			if (d.devices.length > 1 || dev.name) card.appendChild(this.row("rg-dname bright", this.esc(dev.name)));

			const grid = document.createElement("div");
			grid.className = "rg-grid";
			grid.innerHTML =
				this.tile("rg-wifi", `<i class="fa fa-wifi" style="opacity:${wl === null ? 0.4 : [0.2, 0.45, 0.75, 1][wl]}"></i>`, dev.online === false ? "OFFLINE" : "") +
				`<div class="rg-power ${on ? "is-on" : ""}" style="--rg-color:${color}"><i class="fa fa-power-off"></i><span>${dev.on === null ? "?" : on ? "ON" : "OFF"}</span></div>` +
				this.tile("rg-perfume", dev.perfume && dev.perfume.title ? "<i class=\"fa fa-leaf\"></i>" : "?", dev.perfume && dev.perfume.title ? this.esc(dev.perfume.title) : "") +
				this.tile("rg-speed", this.bars(dev.speed || 0), speedName) +
				this.tile("rg-fill", "<i class=\"fa fa-flask\"></i>", dev.fill && dev.fill.title ? this.esc(dev.fill.title) : "");
			card.appendChild(grid);

			// status line like the app: "until 10:12 (1h 59 min)"
			let line = "";
			const nx = dev.next;
			const t = nx && nx.at ? (typeof nx.at === "number" ? (nx.at < 1e12 ? nx.at * 1000 : nx.at) : Date.parse(nx.at)) : 0;
			if (c.showNext && t > Date.now()) line = on ? `until ${this.hhmm(t)} (${this.dur(t - Date.now())})` : `on at ${this.when(t)}`;
			else if (dev.since && dev.on !== null) line = `${on ? "on" : "off"} since ${this.when(dev.since)} (${this.ago(dev.since)})`;
			if (line) card.appendChild(this.row("rg-status dimmed", `<i class="fa fa-clock"></i> ${line}`));
			w.appendChild(card);
		});
		if (!d.devices.length && !d.error) w.appendChild(this.row("dimmed", "No diffuser found on this account"));

		if (c.showHistory > 0 && d.events.length) {
			const multi = d.devices.length > 1;
			const list = document.createElement("div");
			list.className = "rg-history";
			d.events.slice(0, c.showHistory).forEach(e => {
				list.appendChild(this.row("rg-ev dimmed", `<span style="color:${e.on ? c.colorOn : c.colorOff}">●</span> ${multi ? this.esc(e.name) + " " : ""}${e.on ? "turned on" : "turned off"} ${this.when(e.at)}`));
			});
			w.appendChild(list);
		}
		if (d.error) w.appendChild(this.row("rg-error", `<i class="fa fa-exclamation-triangle"></i> ${this.esc(d.error)}`));
		return w;
	}
});
