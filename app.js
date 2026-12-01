import { START_MONTH, END_MONTH, STATUS_LABELS, DAY_STATUS_LABELS, TASK_LABELS, monthLabel, calendarDays, dayStatuses, sortedAppointments, validTime } from "./calendar.js";
import { ONLINE_CONFIG } from "./online-config.js";
import { OnlineStore } from "./online-store.js";

const $ = (selector) => document.querySelector(selector);
const form = $("#appointment-form");
const MAX_PEOPLE = 10;
let data = null;
let currentMonth = START_MONTH;
let pending = false;
let dialogOpen = false;
let editingPerson = null;
let selectedDate = null;
let selectedAppointmentId = null;
let editingAppointment = null;
let detailsTrigger = null;
const noteDrafts = new Map();
let onlineStore = null;

function resetAppointmentForm() {
  editingAppointment = null;
  form.reset();
  $("#add-title").textContent = "Heimspiel eintragen";
  form.querySelector('button[type="submit"]').textContent = "+ Heimspiel hinzufügen";
}

function editAppointment(appointment) {
  editingAppointment = appointment.id;
  $("#title").value = appointment.title;
  $("#date").value = appointment.date;
  $("#time").value = appointment.time;
  $("#add-title").textContent = "Heimspiel ändern";
  form.querySelector('button[type="submit"]').textContent = "Änderungen speichern";
  $("#appointment-dialog").showModal();
  $("#title").focus({ preventScroll: true });
}

function setBusy(value) {
  pending = value;
  $("#calendar-content").querySelectorAll("button, input, select, textarea").forEach((control) => {
    control.disabled = value || !data || control.dataset.unavailable === "true"
      || (editingPerson !== null && !control.closest(".person-editor"));
  });
  if (!value && data && editingPerson === null) {
    $("#previous-month").disabled = currentMonth === START_MONTH;
    $("#next-month").disabled = currentMonth === END_MONTH;
    const addPerson = $("#add-person");
    if (addPerson) addPerson.disabled = data.people.length >= MAX_PEOPLE;
  }
}

function showError(message) {
  document.querySelectorAll(".notice").forEach((item) => {
    item.textContent = message;
    item.hidden = false;
  });
}

function clearNotice() {
  document.querySelectorAll(".notice").forEach((item) => { item.hidden = true; });
}

async function request(payload) {
  if (onlineStore) {
    const action = payload && ["rename", "remove-person", "respond", "task-respond"].includes(payload.action)
      ? { ...payload, peopleVersion: data.peopleVersion } : payload;
    return action ? onlineStore.write(data, action) : onlineStore.read();
  }
  const response = await fetch("api.php", payload ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(["rename", "remove-person", "respond", "task-respond"].includes(payload.action)
      ? { ...payload, peopleVersion: data.peopleVersion }
      : payload)
  } : { cache: "no-store" });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Der Server liefert keine gültigen Kalenderdaten. Ist PHP auf dem Webhosting aktiviert?");
  }
  if (!response.ok) throw new Error(result.error || `Serverfehler (${response.status}).`);
  if (!Array.isArray(result.people) || result.people.length < 1 || result.people.length > MAX_PEOPLE
    || !Array.isArray(result.peopleColors) || result.peopleColors.length !== result.people.length
    || !Number.isInteger(result.peopleVersion) || !Array.isArray(result.appointments)) {
    throw new Error("Der Server liefert ungültige Kalenderdaten.");
  }
  return result;
}

async function refresh() {
  if (ONLINE_CONFIG.mode !== "php" && (!onlineStore || !onlineStore.code)) return;
  if (pending || dialogOpen || $("#appointment-dialog").open || $("#day-details").open || editingPerson !== null || noteDrafts.size || document.activeElement?.matches("input, select, textarea")) return;
  setBusy(true);
  try {
    data = await request();
    clearNotice();
    render();
  } catch (error) {
    showError(`Kalender konnte nicht geladen werden: ${error.message}`);
  } finally {
    setBusy(false);
  }
}

async function save(payload, preserveOnError = false, onSuccess = null) {
  if (pending || !data) return false;
  setBusy(true);
  try {
    data = await request(payload);
    clearNotice();
    if (payload.action === "rename" || payload.action === "add-person" || payload.action === "remove-person") editingPerson = null;
    if (onSuccess) onSuccess();
    render();
    return true;
  } catch (error) {
    showError(`Änderung nicht gespeichert: ${error.message}`);
    if (!preserveOnError) render();
    return false;
  } finally {
    setBusy(false);
  }
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function noteField(appointment, task, taskLabel) {
  const key = `${appointment.id}:${task || "game"}`;
  const saved = task ? (appointment.tasks?.[task]?.note || "") : (appointment.note || "");
  const wrapper = element("div", "note-field");
  const label = element("label", "", task ? "Notiz zur Aufgabe" : "Notiz zum Heimspiel");
  const input = element("textarea");
  input.rows = 3;
  input.maxLength = 500;
  input.placeholder = "Platz für Hinweise …";
  input.value = noteDrafts.has(key) ? noteDrafts.get(key) : saved;
  input.setAttribute("aria-label", `${task ? `Notiz ${taskLabel}` : "Notiz Heimspiel"} für ${appointment.title} am ${formatDate(appointment.date)}`);
  const button = element("button", "details-button note-save", "Notiz speichern");
  button.type = "button";
  const state = element("span", "note-state");
  state.setAttribute("aria-live", "polite");
  function updateState() {
    const dirty = input.value !== saved;
    if (dirty) noteDrafts.set(key, input.value);
    else noteDrafts.delete(key);
    state.textContent = dirty ? "Noch nicht gespeichert" : "";
  }
  input.addEventListener("input", updateState);
  button.addEventListener("click", async () => {
    const payload = { action: task ? "task-note" : "game-note", id: appointment.id, note: input.value };
    if (task) payload.task = task;
    await save(payload, true, () => noteDrafts.delete(key));
  });
  label.append(input);
  wrapper.append(label, button, state);
  updateState();
  return wrapper;
}

function avatar(index) {
  const name = data.people[index];
  return element("span", `avatar person-${data.peopleColors[index]}`, name.trim().slice(0, 1).toLocaleUpperCase("de"));
}

function renderPeople() {
  const container = $("#people");
  container.replaceChildren();
  data.people.forEach((name, index) => {
    const button = element("button", "person");
    button.type = "button";
    button.setAttribute("aria-label", `Namen von ${name} ändern`);
    button.append(avatar(index), document.createTextNode(name), element("span", "person-edit", "✎"));
    button.addEventListener("click", () => {
      if (editingPerson !== null) return;
      editingPerson = index;
      const editor = element("form", "person-editor");
      const input = element("input");
      input.type = "text";
      input.value = name;
      input.maxLength = 30;
      input.required = true;
      input.setAttribute("aria-label", `Neuer Name für ${name}`);
      const submit = element("button", "person-save", "Speichern");
      submit.type = "submit";
      const cancel = element("button", "person-cancel", "Abbrechen");
      cancel.type = "button";
      const remove = element("button", "person-remove", "Person löschen");
      remove.type = "button";
      remove.disabled = data.people.length <= 1;
      remove.dataset.unavailable = String(data.people.length <= 1);
      remove.title = data.people.length <= 1 ? "Mindestens eine Person muss im Team bleiben." : `Person ${name} löschen`;
      const closeEditor = () => {
        editingPerson = null;
        renderPeople();
        setBusy(false);
        container.querySelectorAll(".person")[index].focus();
      };
      cancel.addEventListener("click", closeEditor);
      remove.addEventListener("click", () => {
        input.hidden = true;
        submit.hidden = true;
        remove.hidden = true;
        const warning = element("span", "person-warning", `„${name}“ und alle zugehörigen Angaben dauerhaft löschen?`);
        const confirm = element("button", "person-remove", "Ja, endgültig löschen");
        confirm.type = "button";
        editor.insertBefore(warning, cancel);
        editor.insertBefore(confirm, cancel);
        confirm.addEventListener("click", async () => {
          if (await save({ action: "remove-person", person: index }, true)) {
            $("#add-person").focus();
          } else {
            confirm.focus();
          }
        });
        confirm.focus();
      });
      editor.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeEditor();
      });
      editor.addEventListener("submit", async (event) => {
        event.preventDefault();
        const newName = input.value.trim();
        if (!newName || Array.from(newName).length > 30) {
          showError("Der Name muss zwischen 1 und 30 Zeichen lang sein.");
          input.focus();
          return;
        }
        if (newName === name) {
          closeEditor();
          return;
        }
        if (await save({ action: "rename", person: index, name: newName }, true)) {
          container.querySelectorAll(".person")[index].focus();
        } else {
          input.focus();
        }
      });
      editor.append(avatar(index), input, submit, remove, cancel);
      button.replaceWith(editor);
      setBusy(false);
      remove.disabled = data.people.length <= 1;
      input.focus();
      input.select();
    });
    container.append(button);
  });
  const addButton = element("button", "person add-person", data.people.length >= MAX_PEOPLE ? "Maximal 10 Personen" : "+ Person hinzufügen");
  addButton.id = "add-person";
  addButton.type = "button";
  addButton.disabled = data.people.length >= MAX_PEOPLE;
  addButton.addEventListener("click", () => {
    if (editingPerson !== null) return;
    editingPerson = "new";
    const editor = element("form", "person-editor");
    const input = element("input");
    input.type = "text";
    input.maxLength = 30;
    input.required = true;
    input.placeholder = "Name";
    input.setAttribute("aria-label", "Name der neuen Person");
    const submit = element("button", "person-save", "Hinzufügen");
    submit.type = "submit";
    const cancel = element("button", "person-cancel", "Abbrechen");
    cancel.type = "button";
    const closeEditor = () => {
      editingPerson = null;
      renderPeople();
      setBusy(false);
      $("#add-person").focus();
    };
    cancel.addEventListener("click", closeEditor);
    editor.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeEditor();
    });
    editor.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name || Array.from(name).length > 30) {
        showError("Der Name muss zwischen 1 und 30 Zeichen lang sein.");
        input.focus();
        return;
      }
      if (await save({ action: "add-person", name }, true)) {
        const people = container.querySelectorAll(".person:not(.add-person)");
        people[people.length - 1].focus();
      } else {
        input.focus();
      }
    });
    editor.append(input, submit, cancel);
    addButton.replaceWith(editor);
    setBusy(false);
    input.focus();
  });
  container.append(addButton);
}

function renderCalendar() {
  $("#month-label").textContent = monthLabel(currentMonth);
  $("#previous-month").disabled = currentMonth === START_MONTH;
  $("#next-month").disabled = currentMonth === END_MONTH;
  const container = $("#calendar");
  container.replaceChildren();
  const dates = new Set(data.appointments.map((appointment) => appointment.date));
  for (const date of calendarDays(currentMonth)) {
    if (!date) {
      container.append(element("span", "empty-day"));
      continue;
    }
    const hasAppointment = dates.has(date);
    const day = element("button", `day${hasAppointment ? " has-appointment" : ""}${selectedDate === date ? " selected" : ""}`);
    day.dataset.date = date;
    day.type = "button";
    day.append(element("span", "day-number", String(Number(date.slice(-2)))));
    let statusDescription = "";
    if (hasAppointment) {
      const indicators = element("span", `day-supporters${data.people.length > 3 ? " many-people" : ""}`);
      indicators.setAttribute("aria-hidden", "true");
      statusDescription = data.people.map((name, index) => {
        const statuses = dayStatuses(data.appointments, date, index);
        const status = statuses.length === 1 ? statuses[0] : "mixed";
        const indicator = avatar(index);
        indicator.classList.add(`day-status-${status}`);
        const text = statuses.map((value) => DAY_STATUS_LABELS[value]).join(" / ");
        indicator.title = `${name}: ${text}`;
        indicators.append(indicator);
        return `${name}: ${text}`;
      }).join(", ");
      day.append(indicators);
    }
    day.setAttribute("aria-label", `${Number(date.slice(-2))}. ${monthLabel(currentMonth)}${hasAppointment ? `, Heimspiel. ${statusDescription}` : ""}`);
    day.addEventListener("click", () => selectDate(date));
    container.append(day);
  }
}

function formatDate(date) {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(year, month - 1, day));
}

function selectDate(date, appointmentId = null) {
  detailsTrigger = appointmentId ? { appointmentId } : { date };
  selectedDate = date;
  selectedAppointmentId = appointmentId;
  const [year, month] = date.split("-").map(Number);
  currentMonth = (year - 2026) * 12 + month - 1;
  renderCalendar();
  renderDayDetails();
  $("#day-details").showModal();
  $("#day-details-heading").focus({ preventScroll: true });
}

function renderDayDetails() {
  const container = $("#day-details-content");
  container.replaceChildren();
  if (!selectedDate) return;
  const heading = element("h2", "", formatDate(selectedDate));
  heading.id = "day-details-heading";
  heading.tabIndex = -1;
  container.append(element("p", "section-label", "SPIELTAG-DETAILS"), heading);
  const appointments = sortedAppointments(data.appointments.filter((item) =>
    item.date === selectedDate && (!selectedAppointmentId || item.id === selectedAppointmentId)));
  if (!appointments.length) {
    container.append(element("p", "muted", "An diesem Tag ist kein Heimspiel eingetragen."));
    return;
  }
  for (const appointment of appointments) {
    const game = element("div", "detail-game");
    game.append(element("h3", "", appointment.title), element("p", "muted", appointment.time ? `Spielbeginn: ${appointment.time} Uhr` : "Spielbeginn: noch nicht eingetragen"));
    game.append(noteField(appointment, null, null));
    const general = element("section", "general-status");
    general.append(element("h4", "", "Allgemeine Verfügbarkeit am Spieltag"), element("p", "muted", "Eine Änderung überschreibt deine Angaben für alle fünf Aufgaben. Danach kannst du jede Aufgabe einzeln ändern – auch für den Vortag."));
    const generalResponses = element("div", "general-responses");
    data.people.forEach((name, index) => {
      const wrapper = element("label", "task-response");
      const identity = element("span", "task-person");
      identity.append(avatar(index), document.createTextNode(name));
      const select = element("select");
      select.setAttribute("aria-label", `Spieltag: ${name} für ${appointment.title} am ${formatDate(selectedDate)}`);
      for (const [value, label] of Object.entries(DAY_STATUS_LABELS)) {
        const option = element("option", "", label);
        option.value = value;
        select.append(option);
      }
      select.value = appointment.responses?.[index] || "unset";
      select.dataset.status = select.value;
      select.addEventListener("change", () => save({ action: "respond", id: appointment.id, person: index, status: select.value }));
      wrapper.append(identity, select);
      generalResponses.append(wrapper);
    });
    general.append(generalResponses);
    game.append(general);
    const tasks = element("div", "task-grid");
    for (const [task, label] of Object.entries(TASK_LABELS)) {
      const taskData = appointment.tasks?.[task];
      const block = element("section", "task-card");
      block.append(element("h4", "", label));
      const dateLabel = element("label", "", "Datum");
      const date = element("input", "task-date");
      date.type = "date";
      date.value = taskData?.date || "";
      date.setAttribute("aria-label", `Datum ${label} für ${appointment.title} am ${formatDate(selectedDate)}`);
      date.addEventListener("change", () => save({ action: "task-date", id: appointment.id, task, date: date.value }));
      dateLabel.append(date);
      block.append(dateLabel, element("p", "task-date-hint", "Leer = am Spieltag"));
      const timeLabel = element("label", "", "Uhrzeit (24 Std.)");
      const time = element("input", "task-time");
      time.type = "text";
      time.placeholder = "HH:MM";
      time.maxLength = 5;
      time.autocomplete = "off";
      time.value = taskData?.time || "";
      time.setAttribute("aria-label", `Uhrzeit ${label} für ${appointment.title} am ${formatDate(selectedDate)}`);
      time.addEventListener("change", () => {
        if (!validTime(time.value)) {
          time.value = taskData?.time || "";
          showError(`Uhrzeit für ${label} nicht gespeichert. Bitte im 24-Stunden-Format HH:MM eingeben, z. B. 19:30.`);
          return;
        }
        save({ action: "task-time", id: appointment.id, task, time: time.value });
      });
      time.addEventListener("keydown", (event) => {
        if (event.key === "Enter") time.blur();
      });
      timeLabel.append(time);
      block.append(timeLabel);
      const responses = element("div", "task-responses");
      data.people.forEach((name, index) => {
        const wrapper = element("label", "task-response");
        const identity = element("span", "task-person");
        identity.append(avatar(index), document.createTextNode(name));
        const select = element("select");
        select.setAttribute("aria-label", `${label}: Support von ${name} für ${appointment.title} am ${formatDate(selectedDate)}`);
        for (const [value, statusLabel] of Object.entries(STATUS_LABELS)) {
          const option = element("option", "", statusLabel);
          option.value = value;
          select.append(option);
        }
        select.value = taskData?.responses?.[index] || "unset";
        select.dataset.status = select.value;
        select.addEventListener("change", () => save({ action: "task-respond", id: appointment.id, task, person: index, status: select.value }));
        wrapper.append(identity, select);
        responses.append(wrapper);
      });
      block.append(responses, noteField(appointment, task, label));
      tasks.append(block);
    }
    game.append(tasks);
    container.append(game);
  }
}

function renderAppointments() {
  const container = $("#appointments");
  container.replaceChildren();
  const appointments = sortedAppointments(data.appointments);
  $("#appointment-count").textContent = String(appointments.length);
  if (!appointments.length) {
    container.append(element("div", "empty-state", "Noch keine Heimspiele eingetragen. Trage den ersten feststehenden Spieltag ein."));
    return;
  }
  for (const appointment of appointments) {
    const card = element("article", "appointment");
    card.dataset.id = appointment.id;
    const dateBox = element("div", "date-box");
    const [year, month, day] = appointment.date.split("-").map(Number);
    dateBox.append(element("strong", "", String(day)), element("span", "", new Intl.DateTimeFormat("de-DE", { month: "short" }).format(new Date(year, month - 1, day))));
    const info = element("div", "appointment-info");
    const formattedDate = formatDate(appointment.date);
    info.append(element("h3", "", appointment.title), element("p", "", `${formattedDate}${appointment.time ? ` · ${appointment.time} Uhr` : ""}`));
    const details = element("button", "details-button", "Aufgaben ansehen");
    details.type = "button";
    details.setAttribute("aria-label", `Aufgaben für ${appointment.title} am ${formattedDate} ansehen`);
    details.addEventListener("click", () => selectDate(appointment.date, appointment.id));
    const edit = element("button", "details-button", "Ändern");
    edit.type = "button";
    edit.setAttribute("aria-label", `Heimspiel ${appointment.title} am ${formattedDate} ändern`);
    edit.addEventListener("click", () => editAppointment(appointment));
    const remove = element("button", "delete-button", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", `Heimspiel ${appointment.title} am ${formattedDate} löschen`);
    remove.addEventListener("click", async () => {
      dialogOpen = true;
      const confirmed = window.confirm(`Heimspiel „${appointment.title}“ am ${formattedDate} wirklich löschen?`);
      dialogOpen = false;
      if (confirmed) await save({ action: "delete", id: appointment.id });
    });
    card.append(dateBox, info, details, edit, remove);
    container.append(card);
  }
}

function render() {
  renderPeople();
  renderCalendar();
  renderDayDetails();
  renderAppointments();
  form.querySelector('button[type="submit"]').disabled = !data;
}

$("#previous-month").addEventListener("click", () => {
  if (currentMonth > START_MONTH) { currentMonth--; renderCalendar(); }
});
$("#next-month").addEventListener("click", () => {
  if (currentMonth < END_MONTH) { currentMonth++; renderCalendar(); }
});
$("#open-appointment").addEventListener("click", () => {
  resetAppointmentForm();
  clearNotice();
  $("#appointment-dialog").showModal();
  $("#title").focus();
});
$("#close-appointment").addEventListener("click", () => { if (!pending) $("#appointment-dialog").close(); });
$("#cancel-edit").addEventListener("click", () => { if (!pending) $("#appointment-dialog").close(); });
for (const dialog of [$("#appointment-dialog"), $("#day-details")]) {
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (!pending) dialog.close();
    }
  });
}
$("#appointment-dialog").addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
$("#appointment-dialog").addEventListener("close", resetAppointmentForm);
$("#close-details").addEventListener("click", () => { if (!pending) $("#day-details").close(); });
$("#day-details").addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
$("#day-details").addEventListener("close", () => {
  selectedDate = null;
  selectedAppointmentId = null;
  renderCalendar();
  if (noteDrafts.size) showError("Ungespeicherte Notizen bleiben in dieser Ansicht erhalten. Bitte öffne das Heimspiel erneut und speichere sie.");
  if (detailsTrigger?.appointmentId) {
    document.querySelector(`.appointment[data-id="${detailsTrigger.appointmentId}"] .details-button`)?.focus();
  } else if (detailsTrigger?.date) {
    document.querySelector(`.day[data-date="${detailsTrigger.date}"]`)?.focus();
  }
  detailsTrigger = null;
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const date = $("#date").value;
  const payload = { action: editingAppointment ? "edit" : "add", title: $("#title").value, date, time: $("#time").value };
  if (editingAppointment) payload.id = editingAppointment;
  if (await save(payload)) {
    const [year, month] = date.split("-").map(Number);
    currentMonth = (year - 2026) * 12 + month - 1;
    renderCalendar();
    $("#appointment-dialog").close();
  }
});
form.querySelector('button[type="submit"]').disabled = true;
if (ONLINE_CONFIG.mode === "php") {
  refresh();
} else if (ONLINE_CONFIG.mode === "supabase") {
  $("#calendar-content").hidden = true;
  $("#online-login").hidden = false;
  try {
    onlineStore = new OnlineStore(ONLINE_CONFIG);
  } catch (error) {
    showError(error.message);
    $("#login-form button").disabled = true;
  }
} else {
  $("#calendar-content").hidden = true;
  showError("Der Kalender ist nicht korrekt konfiguriert.");
}
$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("#login-form button");
  button.disabled = true;
  try {
    data = await onlineStore.login($("#access-code").value);
    $("#access-code").value = "";
    $("#online-login").hidden = true;
    $("#calendar-content").hidden = false;
    clearNotice();
    render();
    setBusy(false);
  } catch (error) {
    $("#access-code").value = "";
    showError(error.message);
  } finally {
    button.disabled = false;
  }
});
setInterval(refresh, 15000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
window.addEventListener("beforeunload", (event) => {
  if (noteDrafts.size) {
    event.preventDefault();
    event.returnValue = "";
  }
});
