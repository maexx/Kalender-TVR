import { updateCalendar } from "./calendar-update.js";

export class OnlineStore {
  constructor(config, fetcher = (...args) => fetch(...args)) {
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.url) || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(config.publishableKey)) {
      throw new Error("Die Supabase-Konfiguration benötigt die Projektadresse und einen Publishable Key.");
    }
    this.url = `${config.url}/rest/v1/rpc/calendar_access`;
    this.key = config.publishableKey;
    this.fetcher = fetcher;
    this.code = null;
    this.revision = null;
  }

  async call(code, operation, revision = null, value = null) {
    const response = await this.fetcher(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: this.key, Authorization: `Bearer ${this.key}` },
      body: JSON.stringify({ access_code: code, operation, expected_revision: revision, new_data: value }),
      cache: "no-store"
    });
    if (!response.ok) throw new Error(`Der Online-Kalender ist nicht erreichbar (HTTP ${response.status}).`);
    const result = await response.json();
    if (result.status === "denied") throw new Error("Code falsch oder Kalender vorübergehend gesperrt. Bitte später erneut versuchen.");
    if (result.status === "conflict") throw new Error("Der Kalender wurde zwischenzeitlich geändert. Bitte neu laden und die Änderung erneut vornehmen.");
    if (result.status !== "ok" || !Number.isSafeInteger(result.revision) || result.revision < 0
      || !Array.isArray(result.data?.people) || result.data.people.length < 1 || result.data.people.length > 10
      || !Array.isArray(result.data.peopleColors) || result.data.peopleColors.length !== result.data.people.length
      || !Number.isSafeInteger(result.data.peopleVersion) || !Array.isArray(result.data.appointments)) {
      throw new Error("Der Online-Kalender liefert ungültige Daten.");
    }
    this.revision = result.revision;
    return result.data;
  }

  async login(code) {
    if (!/^\d{4}$/.test(code)) throw new Error("Bitte vier Ziffern eingeben.");
    const data = await this.call(code, "read");
    this.code = code;
    return data;
  }

  async read() {
    if (!this.code) throw new Error("Bitte erneut anmelden.");
    return this.call(this.code, "read");
  }

  async write(data, action) {
    if (!this.code || this.revision === null) throw new Error("Bitte erneut anmelden.");
    const updated = updateCalendar(data, action);
    return this.call(this.code, "write", this.revision, updated);
  }

  logout() {
    this.code = null;
    this.revision = null;
  }
}
