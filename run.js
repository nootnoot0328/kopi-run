/* Today's run, shared by a team's phones: who is in, what they drink today,
   and whether the buyer is already at the counter. Changes are queued and
   sent in order, so a tap made offline still lands once the phone reconnects. */
globalThis.KopiRun = class KopiRun {
  constructor(token, fetcher = fetch) {
    this.token = token;
    this.fetcher = (...args) => fetcher(...args);
    this.listeners = new Set();
    this.paused = [];
    this.picks = [];        // as last confirmed by the server
    this.ordering = null;   // { device, startedAt, until } while someone is at the counter
    this.queue = [];        // changes not yet confirmed, oldest first
    this.sending = false;
    this.generation = 0;    // bumps on every local change, so a slow refresh cannot undo it
    this.offline = false;
    this.skew = 0;          // server clock minus phone clock
  }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { this.listeners.forEach(fn => fn()); }
  async request(method, body) {
    const response = await this.fetcher('/api/run', {
      method, cache: 'no-store', credentials: 'omit',
      headers: { Authorization: 'Bearer ' + this.token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (!response.ok) { const error = new Error(data.error || 'Could not reach the team.'); error.status = response.status; throw error; }
    return data;
  }
  apply(data) {
    this.day = data.day;
    this.paused = data.paused || [];
    this.picks = data.picks;
    this.ordering = data.ordering;
    if (Number.isFinite(data.now)) this.skew = data.now - Date.now();
  }
  async load() { this.apply(await this.request('GET')); this.offline = false; this.emit(); }
  async refresh() {
    if (this.sending || this.queue.length) return this.flush();
    const generation = this.generation;
    try {
      const data = await this.request('GET');
      if (generation !== this.generation || this.queue.length) return false;
      this.apply(data); this.offline = false; return true;
    } catch { this.offline = true; return false; }
    finally { this.emit(); }
  }
  push(op) {
    // Preserve the order of drink edits and toggles, even offline.
    this.queue.push(op);
    this.generation++;
    this.emit();
    return this.flush();
  }
  pick(key, who, drink, resume = false) {
    return this.push({ action: 'pick', key, who, drink: drink ?? null, resume,
      day: KopiSettings.singaporeDay(new Date(Date.now() + this.skew)).date });
  }
  setOrdering(device, on) {
    this.queue = this.queue.filter(q => q.action !== 'ordering' || q === this.inFlight);
    return this.push({ action: 'ordering', device, on });
  }
  finish(device) { return this.push({ action: 'finish', device }); }
  async flush() {
    if (this.sending) return this.sendTask;
    this.sendTask = (async () => {
      this.sending = true;
      try {
        while (this.queue.length) {
          const op = this.inFlight = this.queue[0];
          let data;
          try { data = await this.request('POST', op); }
          catch (error) {
            // A rejected change (4xx) would fail forever; drop it. Network trouble keeps it for the next try.
            if (error.status >= 400 && error.status < 500) { this.queue.shift(); continue; }
            this.offline = true; return false;
          } finally { this.inFlight = null; }
          this.queue.shift();
          this.apply(data);
          this.offline = false;
        }
        return true;
      } finally { this.sending = false; this.emit(); }
    })();
    return this.sendTask;
  }
  get unsent() { return this.queue.filter(op => op.action === 'pick' || op.action === 'finish').length; }
  /* Who is at the counter, counting this phone's own unsent changes. */
  orderingBy(now = Date.now()) {
    const serverNow = now + this.skew;
    let status = this.ordering;
    for (const op of this.queue) {
      if (op.action === 'finish') status = null;
      else if (op.action === 'ordering' && op.on) status = { device: op.device, startedAt: status?.device === op.device ? status.startedAt : serverNow, until: serverNow + 20 * 60 * 1000 };
      else if (op.action === 'ordering' && status?.device === op.device) status = null;
    }
    return status && status.until > serverNow ? status : null;
  }
  /* Today's picks as { name: drink }, for the roster this phone has now.
     People are matched by their stable identity, so a rename keeps their drink. */
  view(roster, includePaused = false) {
    const today = KopiSettings.singaporeDay(new Date(Date.now() + this.skew)).date;
    const byKey = new Map();
    if (!this.day || this.day === today) {
      for (const p of this.paused) byKey.set(p.key, { ...p, paused: true });
      for (const p of this.picks) byKey.set(p.key, p);
    }
    for (const op of this.queue) {
      if (op.action === 'finish') byKey.clear();
      else if (op.action === 'pick' && op.day === today) {
        const last = byKey.get(op.key);
        if (op.drink === null) {
          if (last) byKey.set(op.key, { ...last, paused: true });
        } else {
          const drink = op.resume && last ? last.drink : op.drink;
          byKey.set(op.key, { key: op.key, who: op.who, drink });
        }
      }
    }
    const out = {};
    for (const pick of byKey.values()) {
      if (pick.paused && !includePaused) continue;
      const person = roster.find(p => KopiPeople.identity(p) === pick.key) || roster.find(p => p.name === pick.who);
      if (person) out[person.name] = pick.drink;
    }
    return out;
  }
};
