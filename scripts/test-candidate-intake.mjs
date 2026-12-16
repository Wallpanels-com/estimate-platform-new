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
