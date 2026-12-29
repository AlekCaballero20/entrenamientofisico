"use strict";

const GymWeek = (() => {
  const catalog = typeof module === "object" ? require("./functions/exercise-catalog") : window.GymCatalog;
  const equipment = {
    mancuernas: ["Mancuernas o pesas", /\b(?:mancuernas?|pesas?)\b/],
    disco: ["Discos de pesas", /\bdiscos?\b/],
    "banda elástica": ["Theraband o banda elástica", /\b(?:thera ?bands?|bandas?|ligas?)\b/],
    minitrampolín: ["Minitrampolín con barra", /\b(?:mini ?)?trampolin(?:es)?\b/],
    soga: ["Soga para saltar · incluye saltos", /\b(?:sogas?|cuerdas? para saltar|comba)\b/],
    "rodillo de espuma": ["Rodillo de espuma", /\b(?:rodillo|foam roller)\b/]
  };

  function suggest(description) {
    const text = catalog.normalizeName(description);
    if (/\b(?:sin|evitar|evita|no|excepto|menos)\b/.test(text)) return [];
    return Object.keys(equipment).filter(key => equipment[key][1].test(text));
  }

  function build(selected) {
    const available = new Set(selected);
    function choose(...ids) {
      return ids.find(id => catalog.records[id].equipment.every(item => available.has(item)));
    }
    const days = [
      ["Piernas y espalda", "marcha", "hombros", "pasos_laterales",
        choose("sentadilla_mancuerna", "sentadilla_corporal"), choose("remo_banda", "remo_mancuernas", "escapulas"),
        "marcha_brazos", "puente_gluteos", "dead_bug_talones", choose("rodillo_pantorrillas", "punta_flex"), "respiracion_diafragmatica"],
      ["Cardio y coordinación", "marcha_brazos", "tobillos", "brazos",
        choose("paso_trampolin", "pasos_laterales"), choose("sentadilla_disco", "sentadilla_corporal"),
        choose("curl_banda", "curl_mancuernas", "hombros"), "pasos_adelante_atras", "dead_bug_talones", "deslizamientos_talon", "descanso_supino"],
      ["Fuerza y estabilidad", "marcha", "tobillos", "hombros",
        choose("soga_basica", "marcha_brazos"), choose("bisagra_mancuernas", "sentadilla_corporal"),
        choose("apertura_banda", "brazos"), choose("press_suelo_mancuernas", "apertura_pecho_supina"),
        "dead_bug_talones", "puente_gluteos", "respiracion_diafragmatica"]
    ];
    const routines = days.map(([focus, ...ids], index) => {
      // Diez bloques de 150 s, incluidas las pausas y los cambios de equipo.
      const exercises = ids.map((id, i) => {
        const exercise = catalog.toExercise(catalog.records[id]);
        if (id === "rodillo_pantorrillas") {
          return { ...exercise, sets: 1, duration: 20, rest: 0, restAfter: 30 };
        }
        const extra = ids[8] === "rodillo_pantorrillas" && i < 8 ? (i < 4 ? 12 : 13) : 0;
        return { ...exercise, sets: 4, duration: i === 9 ? 30 : 25, rest: 10, restAfter: i === 9 ? 0 : 20 + extra };
      });
      return {
        name: "Día " + (index + 1) + " · " + focus, tag: "Cuerpo completo",
        targetMin: 25, equipment: [...new Set(exercises.flatMap(ex => ex.exerciseMeta.equipment))],
        exercises, generationNotes: ["Usa cargas ligeras y descansa si lo necesitas. Revisa las instrucciones antes de empezar."]
      };
    });
    return { name: "Cuerpo completo · 3 días", routines };
  }

  return { equipment, suggest, build };
})();
if (typeof module === "object") module.exports = GymWeek;
