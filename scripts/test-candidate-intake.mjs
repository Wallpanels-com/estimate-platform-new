import assert from "node:assert/strict";
import { parseIntake } from "../apps/frontend/src/lib/candidateIntake.ts";
const fields = parseIntake(
  "Марія Лісова\nqa1234567890@example.org\nТГ: @qa1234567890\nТелефон: +380 67 000 11 22\nДосвід: 5 років\nАнглійська: B2\nНавички: AutoCAD, Revit",
);
assert.deepEqual(fields, {
  name: "Марія Лісова",
  email: "qa1234567890@example.org",
  phone: "+380 67 000 11 22",
  telegram_username: "qa1234567890",
  experience: "5 років",
  english: "B2",
  skills: "AutoCAD, Revit",
  us_market: "",
  drawings: "",
});
const cv = parseIntake(
  "Досвід роботи Проєктний менеджер з 01.2022 по 10.2023 (1 рік) AutoCAD Revit",
);
assert.equal(cv.experience, "Проєктний менеджер · 01.2022–10.2023");
assert.equal(cv.name, "");
assert.equal(cv.phone, "");
assert.equal(cv.skills, "AutoCAD, Revit");
assert.equal(parseIntake("name@example.org").telegram_username, "");
const { intakeNotes } =
  await import("../apps/frontend/src/lib/candidateIntake.ts");
const record = [
  "Марія Лісова",
  "qa@example.org",
  "сколько_лет_опыта_у_вас? от_1_года_до_3_лет",
  "какой_у_вас_уровень_разговорного_английского? могу_свободно_общаться_(b2+)",
  "насколько_хорошо_вы_читаете_технические_чертежи? хорошо_читаю_и_понимаю",
  "Рынок США: 1–3 года",
  "Портфолио: https://example.org",
].join("\n");
const parsed = parseIntake(record);
assert.equal(parsed.experience, "от 1 года до 3 лет");
assert.equal(parsed.drawings, "хорошо читаю и понимаю");
assert.equal(parsed.english, "могу свободно общаться (b2+)");
assert.equal(intakeNotes(record, parsed), "Портфолио: https://example.org");
assert.equal(
  parseIntake(
    "Досвід роботи\nАрхітектор\nз 08.2024 по нині (1 рік)\nКоординатор\nз 01.2022 по 01.2024\nОсвіта\nз 01.2015 по 01.2021",
  ).experience,
  "Архітектор · 08.2024–нині; Координатор · 01.2022–01.2024",
);
