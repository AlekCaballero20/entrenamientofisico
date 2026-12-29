const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { catalog } = require("./routine");

function loadHandler(responseIds = Object.keys(catalog).slice(0, 8), status = "ok", extra = {}) {
  const quota = new Map();
  let providerCalls = 0;
  let transactionQueue = Promise.resolve();
  class HttpsError extends Error {
    constructor(code, message, details) { super(message); this.code = code; this.details = details; }
  }
  const db = {
    collection: () => ({ doc: uid => uid }),
    runTransaction(callback) {
      const result = transactionQueue.then(() => callback({
        get: async ref => ({ data: () => quota.get(ref) }),
        set: (ref, value) => quota.set(ref, value)
      }));
      transactionQueue = result.catch(() => {});
      return result;
    }
  };
  const dependencies = {
    "firebase-admin/app": { initializeApp() {} },
    "firebase-admin/firestore": { getFirestore: () => db },
    "firebase-functions/params": { defineSecret: () => ({ value: () => "test-key" }) },
    "firebase-functions/v2/https": { onCall: (options, handler) => handler, HttpsError },
    "firebase-functions/logger": { warn() {} },
    "./routine": require("./routine"),
    "./exercise-catalog": require("./exercise-catalog"),
    "./images": { createImageGenerator: () => null }
  };
  const sandbox = {
    exports: {}, Intl, Date, Set, AbortSignal,
    require: name => dependencies[name],
    fetch: async () => {
      providerCalls++;
      return {
        ok: true,
        json: async () => ({ candidates: [{
          finishReason: "STOP",
          content: { parts: [{ text: JSON.stringify({ status, exerciseIds: responseIds, ...extra }) }] }
        }] })
      };
    }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve("./index"), "utf8"), sandbox);
  return { handler: sandbox.exports.generateRoutine, providerCalls: () => providerCalls };
}

function request(uid = "test-user") {
  return {
    auth: { uid, token: { email: "alekcaballeromusic@gmail.com", email_verified: true } },
    data: { minutes: 20, prompt: "Movilidad suave de cuerpo completo" }
  };
}

test("genera un programa de tres días con una sola solicitud", async () => {
  const ids = Object.keys(catalog);
  const { handler, providerCalls } = loadHandler([], "ok", {
    programName: "Movilidad semanal",
    days: ["Caderas", "Espalda", "Hombros"].map((focus, index) => ({
      focus, exerciseIds: ids.slice(index * 8, index * 8 + 8)
    }))
  });
  const req = request();
  req.data.days = 3;
  const result = await handler(req);
  assert.equal(result.name, "Movilidad semanal");
  assert.equal(result.routines.length, 3);
  assert.equal(result.routines[2].name, "Día 3 · Hombros");
  assert.ok(result.routines.every(routine => routine.targetMin === 20 && routine.exercises.length > 0));
  assert.equal(providerCalls(), 1);
});

test("genera un programa repartido durante el día sin minutos por sesión", async () => {
  const { handler, providerCalls } = loadHandler([], "ok", {
    days: ["Caderas", "Hombros"].map(focus => ({ focus, exerciseIds: [Object.keys(catalog)[0]] }))
  });
  const req = request();
  req.data = { prompt: "Movilidad suave", days: 2, workoutStyle: "daily" };
  const result = await handler(req);
  assert.equal(result.routines.length, 2);
  for (const routine of result.routines) {
    assert.equal(routine.workoutStyle, "daily");
    assert.equal(routine.targetMin, 0);
    assert.ok(routine.exercises.length > 0 && routine.exercises.length <= 4);
    assert.ok(routine.exercises.every(ex => ex.sets === 2 && ex.restAfter === 0));
  }
  assert.equal(providerCalls(), 1);
});

test("rechaza programas incompletos y cantidades de días fuera de rango", async () => {
  const { handler, providerCalls } = loadHandler([], "ok", { days: [] });
  const req = request();
  req.data.days = 8;
  await assert.rejects(handler(req), { code: "invalid-argument" });
  assert.equal(providerCalls(), 0);
  req.data.days = 3;
  await assert.rejects(handler(req), { code: "unavailable" });
});

test("bloquea cuentas ajenas y correos sin verificar antes de llamar al modelo", async () => {
  const { handler, providerCalls } = loadHandler();
  const unsigned = request();
  unsigned.auth.token.email_verified = false;
  const stranger = request();
  stranger.auth.token.email = "otra@example.com";
  for (const req of [{ data: {} }, unsigned, stranger]) {
    await assert.rejects(handler(req), { code: "permission-denied" });
  }
  assert.equal(providerCalls(), 0);
});

test("valida las entradas antes de consumir cuota", async () => {
  const { handler, providerCalls } = loadHandler();
  for (const data of [{ minutes: 30, prompt: "Hola" }, { minutes: 20, prompt: " " },
    { minutes: 20, prompt: "a".repeat(1501) }, { minutes: "20", prompt: "Hola" }]) {
    await assert.rejects(handler({ ...request(), data }), { code: "invalid-argument" });
  }
  assert.equal(providerCalls(), 0);
});

test("10 solicitudes concurrentes consumen la cuota y la siguiente queda bloqueada", async () => {
  const { handler, providerCalls } = loadHandler();
  const results = await Promise.allSettled(Array.from({ length: 11 }, () => handler(request())));
  assert.equal(results.filter(result => result.status === "fulfilled").length, 10);
  assert.equal(results.find(result => result.status === "rejected").reason.code, "resource-exhausted");
  assert.equal(providerCalls(), 10);
  await handler(request("another-user"));
  assert.equal(providerCalls(), 11);
});

test("completa una selección vacía o inventada con ejercicios reales compatibles", async () => {
  for (const ids of [[], ["inventado"]]) {
    const result = await loadHandler(ids).handler(request());
    assert.equal(result.exercises.length, 8);
    assert.ok(result.exercises.every(ex => Object.hasOwn(catalog, ex.catalogId)));
  }
});

test("admite una descripción de contexto mayor de 300 caracteres", async () => {
  const req = request();
  req.data.prompt = "Movilidad suave para principiantes. ".repeat(12);
  const result = await loadHandler().handler(req);
  assert.equal(result.exercises.length, 8);
});

test("diferencia valoración de salud y restricciones fuera del catálogo", async () => {
  await assert.rejects(loadHandler([], "health_review").handler(request()), error =>
    error.code === "failed-precondition" && error.details?.reason === "health-review" &&
    error.message.includes("valoración individual"));
  await assert.rejects(loadHandler([], "unsupported", { unavailableRequirement: "trabajo dentro de una piscina" }).handler(request()), error =>
    error.code === "failed-precondition" && error.details?.reason === "unsupported");
});

test("reparte el equipo solicitado en la semana aunque el proveedor solo proponga fuerza", async () => {
  const { handler } = loadHandler([], "ok", {
    days: ["A", "B", "C"].map(focus => ({ focus, exerciseIds: ["curl_mancuernas"] }))
  });
  const req = request();
  req.data = {
    prompt: "Rutina semanal para todo el cuerpo con todos los elementos que tengo: mancuernas, pesas, discos, trampolín, sogas para saltar, theraband, rodillo.",
    days: 3, minutes: 25
  };
  const result = await handler(req);
  const equipment = result.routines.flatMap(day => day.equipment);
  assert.deepEqual(new Set(equipment), new Set(["mancuernas", "disco", "minitrampolín", "soga", "banda elástica", "rodillo de espuma"]));
  assert.equal(result.routines.filter(day => day.equipment.includes("minitrampolín") || day.equipment.includes("soga")).length, 2);
});
