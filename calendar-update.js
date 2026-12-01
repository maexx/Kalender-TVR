const TASKS = ["floor", "vip", "stands", "scaffold", "cleanup"];
const STATUSES = ["unset", "available", "maybe", "unavailable"];
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function fail(message) {
  throw new Error(message);
}

function text(value, max, label) {
  if (typeof value !== "string" || !value.trim() || Array.from(value.trim()).length > max) {
    fail(`${label} muss zwischen 1 und ${max} Zeichen lang sein.`);
  }
  return value.trim();
}

function note(value) {
  if (typeof value !== "string" || Array.from(value).length > 500) {
    fail("Die Notiz darf höchstens 500 Zeichen enthalten.");
  }
  return value;
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 100 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function previousDay(value) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function taskData(appointment, task) {
  appointment.tasks ||= {};
  appointment.tasks[task] ||= {};
  return appointment.tasks[task];
}

function defaults(appointment) {
  Object.assign(taskData(appointment, "floor"), {
    date: previousDay(appointment.date), time: "22:00", dateFollowsGame: true
  });
  for (const task of ["vip", "stands", "scaffold"]) {
    Object.assign(taskData(appointment, task), { date: "", time: "09:30" });
  }
}

function personIndex(data, person) {
  if (!Number.isInteger(person) || person < 0 || person >= data.people.length) {
    fail("Die Person ist ungültig.");
  }
  return person;
}

function status(value) {
  if (!STATUSES.includes(value)) fail("Die Verfügbarkeit ist ungültig.");
  return value;
}

function responses(task, count) {
  task.responses ||= Array(count).fill("unset");
  return task.responses;
}

export function updateCalendar(original, request, createId = () => crypto.randomUUID().replaceAll("-", "")) {
  const data = structuredClone(original);
  const { action } = request;
  if (["rename", "remove-person", "respond", "task-respond"].includes(action)
      && request.peopleVersion !== data.peopleVersion) {
    fail("Das Team wurde zwischenzeitlich geändert. Bitte die Seite aktualisieren und die Änderung erneut vornehmen.");
  }

  if (action === "add" || action === "edit") {
    const title = text(request.title, 80, "Der Name des Termins");
    const date = request.date;
    const time = request.time ?? "";
    if (!validDate(date) || date < "2026-12-01" || date > "2027-04-30") {
      fail("Das Datum muss zwischen Dezember 2026 und April 2027 liegen.");
    }
    if (typeof time !== "string" || (time && !TIME.test(time))) fail("Die Uhrzeit ist ungültig.");
    if (action === "add") {
      if (data.appointments.length >= 200) fail("Es können höchstens 200 Termine gespeichert werden.");
      const appointment = { id: createId(), title, date, time, responses: Array(data.people.length).fill("unset") };
      defaults(appointment);
      data.appointments.push(appointment);
    } else {
      const appointment = data.appointments.find((item) => item.id === request.id);
      if (!appointment) fail("Der Termin wurde nicht gefunden. Bitte die Seite aktualisieren.");
      Object.assign(appointment, { title, date, time });
      if (appointment.tasks?.floor?.dateFollowsGame === true) appointment.tasks.floor.date = previousDay(date);
    }
    return data;
  }

  if (action === "add-person") {
    if (data.people.length >= 10) fail("Es können höchstens 10 Personen teilnehmen.");
    data.people.push(text(request.name, 30, "Der Name"));
    data.peopleColors.push(Array.from({ length: 10 }, (_, index) => index).find((color) => !data.peopleColors.includes(color)));
    data.peopleVersion++;
    for (const appointment of data.appointments) {
      appointment.responses.push("unset");
      for (const task of Object.values(appointment.tasks || {})) {
        if (task.responses) task.responses.push("unset");
      }
    }
    return data;
  }
  if (action === "rename" || action === "remove-person") {
    const person = personIndex(data, request.person);
    if (action === "rename") {
      data.people[person] = text(request.name, 30, "Der Name");
    } else {
      if (data.people.length <= 1) fail("Mindestens eine Person muss im Team bleiben.");
      data.people.splice(person, 1);
      data.peopleColors.splice(person, 1);
      for (const appointment of data.appointments) {
        appointment.responses.splice(person, 1);
        for (const task of Object.values(appointment.tasks || {})) {
          if (task.responses) task.responses.splice(person, 1);
        }
      }
    }
    data.peopleVersion++;
    return data;
  }

  if (!["respond", "delete", "game-note", "task-note", "task-time", "task-date", "task-respond", "apply-task-defaults"].includes(action)) {
    fail("Diese Aktion ist nicht bekannt.");
  }
  const index = data.appointments.findIndex((item) => item.id === request.id);
  if (index < 0) fail("Der Termin wurde nicht gefunden. Bitte die Seite aktualisieren.");
  const appointment = data.appointments[index];
  if (action === "delete") data.appointments.splice(index, 1);
  else if (action === "game-note") appointment.note = note(request.note);
  else if (action === "apply-task-defaults") defaults(appointment);
  else if (action === "respond") {
    const person = personIndex(data, request.person);
    const value = status(request.status);
    appointment.responses[person] = value;
    for (const task of TASKS) responses(taskData(appointment, task), data.people.length)[person] = value;
  } else {
    if (!TASKS.includes(request.task)) fail("Die Aufgabe ist ungültig.");
    const task = taskData(appointment, request.task);
    if (action === "task-note") task.note = note(request.note);
    else if (action === "task-time") {
      if (typeof request.time !== "string" || (request.time && !TIME.test(request.time))) fail("Die Uhrzeit ist ungültig.");
      task.time = request.time;
    } else if (action === "task-date") {
      if (request.date !== "" && !validDate(request.date)) fail("Das Datum der Aufgabe ist ungültig.");
      task.date = request.date;
      if (request.task === "floor") task.dateFollowsGame = false;
    } else {
      responses(task, data.people.length)[personIndex(data, request.person)] = status(request.status);
    }
  }
  return data;
}
