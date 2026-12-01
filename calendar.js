export const START_MONTH = 11;
export const END_MONTH = 15;
export const STATUS_LABELS = {
  unset: "Noch offen",
  available: "✓ Kann unterstützen",
  maybe: "~ Vielleicht",
  unavailable: "× Kann nicht unterstützen"
};
export const TASK_LABELS = {
  floor: "Bodenaufbau",
  scaffold: "Gerüstaufbau",
  vip: "VIP-Aufbau",
  stands: "Tribünenaufbau",
  cleanup: "Abbau"
};

export function validTime(value) {
  return value === "" || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function monthParts(month) {
  const date = new Date(2026, month, 1);
  return { year: date.getFullYear(), month: date.getMonth() };
}

export function monthLabel(month) {
  const { year, month: index } = monthParts(month);
  return new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric" }).format(new Date(year, index, 1));
}

export function calendarDays(month) {
  const { year, month: index } = monthParts(month);
  const offset = (new Date(year, index, 1).getDay() + 6) % 7;
  const length = new Date(year, index + 1, 0).getDate();
  return [...Array(offset).fill(null), ...Array.from({ length }, (_, i) =>
    `${year}-${String(index + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`)];
}

export const DAY_STATUS_LABELS = {
  unset: "Noch offen",
  available: "Da",
  maybe: "Vielleicht",
  unavailable: "Nicht da"
};

export function dayStatuses(appointments, date, person) {
  return [...new Set(appointments.filter((appointment) => appointment.date === date)
    .map((appointment) => appointment.responses?.[person] || "unset"))];
}

export function sortedAppointments(appointments) {
  return [...appointments].sort((a, b) =>
    a.date.localeCompare(b.date) || (a.time || "").localeCompare(b.time || "") || a.title.localeCompare(b.title, "de"));
}
