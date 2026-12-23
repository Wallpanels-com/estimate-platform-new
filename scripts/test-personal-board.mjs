import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = process.env.QA_ORIGIN || "http://127.0.0.1:5897";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const user = {
  id: "a",
  name: "QA",
  is_active: true,
  studio_enabled: true,
  employee_pilot_enabled: true,
  employee_sections: [
    "overview",
    "tasks",
    "profile",
    "leave",
    "documents",
    "onboarding",
  ],
  hr_preview_sections: ["overview"],
  owner_preview: true,
  page_access: ["estimates"],
};
const threads = new Map();
let stored = { stamp: "0", maps: [], info: {} },
  calls = 0,
  offline = false;
const errors = [];
const path = "/employee-pilot/board";
async function open(owner = true) {
  const p = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(4200);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(() => {
    localStorage.setItem("wallpanels.token", "fake");
    localStorage.setItem("wallpanels.ui-language", "ru");
  });
  await p.route("**/api/v1/**", async (r) => {
    const url = new URL(r.request().url()).pathname.slice(7);
    if (url === path) {
      calls++;
      if (new URL(r.request().url()).searchParams.get("since") === stored.stamp)
        return r.fulfill({ json: { stamp: stored.stamp } });
      return r.fulfill({ json: stored });
    }
    if (url.startsWith(path + "/maps")) {
      if (offline) return r.fulfill({ status: 503, json: {} });
      if (url.includes("/comments/")) {
        const [map, , card] = url.split("/").slice(-3);
        const rows = threads.get(url) ?? [];
        if (r.request().method() === "POST") {
          rows.push({
            id: String(rows.length),
            author: "QA",
            body: r.request().postDataJSON().body,
            created: new Date().toISOString(),
          });
          threads.set(url, rows);
          stored.info[map].counts[card] = rows.length;
          stored.stamp = String(Number(stored.stamp) + 1);
          return r.fulfill({ status: 204 });
        }
        return r.fulfill({ json: rows });
      }
      if (r.request().method() === "DELETE") {
        const id = url.split("/").at(-1);
        stored.maps = stored.maps.filter((m) => m.id !== id);
        delete stored.info[id];
        stored.stamp = String(Number(stored.stamp) + 1);
        return r.fulfill({ status: 204 });
      }
      const { content, revision } = r.request().postDataJSON();
      if ((stored.info[content.id]?.revision ?? 0) !== revision)
        return r.fulfill({ status: 409, json: {} });
      stored.info[content.id] = {
        revision: revision + 1,
        owner: true,
        counts: {},
        members: 0,
        activity: 0,
      };
      const idx = stored.maps.findIndex((m) => m.id === content.id);
      if (idx === -1) stored.maps.push(content);
      else stored.maps[idx] = content;
      stored.stamp = String(Number(stored.stamp) + 1);
      return r.fulfill({ json: { revision: revision + 1 } });
    }
    await r.fulfill({
      json:
        url.endsWith("reply-counts") ||
        url === "/estimates/managers" ||
        url === "/estimates"
          ? []
          : url === "/auth/me"
            ? {
                ...user,
                owner_preview: owner,
                employee_sections: owner
                  ? [...user.employee_sections, "board"]
                  : user.employee_sections,
              }
            : {
                tasks: [],
                people: [],
                requests: [],
                items: [],
                counts: {},
                documents: [],
                profile: { name: "QA" },
              },
    });
  });
  await p.goto(origin + path);
  return p;
}
try {
  const restricted = await open(false);
  await restricted.waitForURL(origin + "/");
  assert.equal(await restricted.locator('a[href="' + path + '"]').count(), 0);
  assert.equal(calls, 0);
  await restricted.close();
  const p = await open();
  const btn = (name, where = p) =>
    where.getByRole("button", { name, exact: true });
  const node = (title) =>
    p.locator(".react-flow__node").filter({ hasText: title }).first();
  const dialog = p.locator("dialog[open]");
  const save = async (title) => {
    if (title) await dialog.locator("input").fill(title);
    await btn("Сохранить", dialog).click();
    await dialog.waitFor({ state: "hidden" });
    if (!offline)
      await p
        .locator(".mb-status")
        .filter({ hasText: "Сохранено" })
        .waitFor({ state: "attached" });
  };
  await node("Маркетинг").waitFor();
  assert.equal(await p.locator(".react-flow__edge").count(), 11);
  console.log("access and example OK");
  const png = p.waitForEvent("download", { timeout: 12000 });
  await btn("Сохранить карту как PNG").click();
  const image = await png;
  assert.equal(image.suggestedFilename(), "Запуск коллекции.png");
  const data = await (
    await import("node:fs/promises")
  ).readFile(await image.path());
  assert.equal(data.toString("ascii", 1, 4), "PNG");
  assert.ok(data.readUInt32BE(16) > 2400);
  const port = await node("Визуализации")
    .locator(".react-flow__handle-bottom")
    .boundingBox();
  const end = await node("Образцы")
    .locator(".react-flow__handle-top")
    .boundingBox();
  await p.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await p.mouse.down();
  await p.mouse.move(end.x + end.width / 2, end.y + end.height / 2, {
    steps: 15,
  });
  await p.mouse.up();
  await p.waitForFunction(
    () => document.querySelectorAll(".react-flow__edge").length === 12,
  );
  assert.equal(await dialog.count(), 0);
  async function editLatest() {
    const path = p
      .locator(".react-flow__edge")
      .last()
      .locator("path.react-flow__edge-interaction");
    await path.dispatchEvent("click");
    await dialog.waitFor();
  }
  await editLatest();
  await btn("Ветка", dialog).click();
  await btn("Сохранить", dialog).click();
  await dialog.getByRole("alert").waitFor();
  await btn("Отмена", dialog).click();
  console.log("PNG export, drag-to-connect and invalid second parent OK");
  await node("Маркетинг").click();
  await btn("Свернуть ветку").click();
  assert.equal(await node("Каталог").count(), 0);
  await p
    .locator(".mb-context")
    .getByRole("button", { name: "Развернуть ветку" })
    .click();
  await node("Каталог").waitFor();
  await btn("Добавить ветку").click();
  await dialog.locator("textarea").fill("Тестовая заметка");
  await save("Стратегия");
  await btn("Показать всю карту").click();
  await node("Стратегия").dblclick();
  await save("Черновик");
  await node("Черновик").click();
  await btn("Добавить зависимость").click();
  await node("Палитра").click();
  await editLatest();
  await save("Согласовать");
  await p.locator(".mb-edge-label").filter({ hasText: "Согласовать" }).click();
  await btn("Удалить связь").click();
  await btn("Отменить").click();
  await p.getByText("Согласовать", { exact: true }).waitFor();
  await btn("Повторить").click();
  await btn("Упорядочить дерево").click();
  await btn("Показать всю карту").click();
  console.log("links, branch, fold and history OK");
  await btn("Новая карта").click();
  await save("Моя схема");
  await node("Моя схема").click();
  const anchor = await node("Моя схема")
    .locator(".react-flow__handle-right")
    .boundingBox();
  const ax = anchor.x + anchor.width / 2,
    ay = anchor.y + anchor.height / 2;
  await p.mouse.move(ax, ay);
  await p.mouse.down();
  await p.mouse.move(ax + 230, ay - 10, { steps: 30 });
  await p.mouse.up();
  await dialog.getByRole("combobox").click();
  await p.getByRole("option", { name: "Решение", exact: true }).click();
  await save("Проверка сброса");
  await p.locator(".react-flow__edge").first().waitFor({ state: "attached" });
  assert.equal(await p.locator(".react-flow__edge").count(), 1);
  assert.equal(
    await node("Проверка сброса").locator(".mb-tagline").innerText(),
    "Решение",
  );
  await btn("Отменить").click();
  await node("Моя схема").click();
  await p.keyboard.press("Tab");
  await btn("Запуск", dialog).click();
  await save("Первый шаг");
  await btn("Показать всю карту").click();
  const before = await node("Первый шаг").boundingBox();
  const x = before.x + 50,
    y = before.y + 28;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x + 24, y - 108, { steps: 108 });
  await p.mouse.up();
  await p.waitForFunction(
    () => document.querySelector(".mb-status")?.textContent === "Сохранено",
  );
  const after = await node("Первый шаг").boundingBox();
  assert.ok(
    Math.abs(after.y - before.y + 108) < 3,
    JSON.stringify({ before, after }),
  );
  await p.reload();
  await p.locator(".mb-maps [role=combobox]").click();
  await p.getByRole("option", { name: "Моя схема" }).click();
  await node("Первый шаг").waitFor();
  assert.ok(stored.maps[1].cards[1].y < 0);
  const step = node("Первый шаг");
  await step.locator(".lucide-rocket").waitFor();
  const bubble = step.locator(".mb-count");
  const thread = p.locator(".mb-thread:popover-open");
  await step.hover();
  await bubble.click();
  await thread.waitFor();
  assert.equal(await dialog.count(), 0);
  await thread.locator("textarea").fill("На проверку");
  await btn("Закрыть", thread).click();
  await thread.waitFor({ state: "hidden" });
  assert.equal(
    await bubble.evaluate((el) => document.activeElement === el),
    true,
  );
  await bubble.click();
  assert.equal(await thread.locator("textarea").inputValue(), "На проверку");
  await btn("Отправить", thread).click();
  await thread.getByText("На проверку", { exact: true }).waitFor();
  await bubble.getByText("1").waitFor();
  await p.keyboard.press("Escape");
  await thread.waitFor({ state: "hidden" });
  await step.click();
  await btn("Комментарии").click();
  await thread.getByText("На проверку", { exact: true }).waitFor();
  await p.mouse.click(4, 4);
  await thread.waitFor({ state: "hidden" });
  console.log(
    "keyboard, drag, icon persistence, popover, draft, post and reload OK",
  );
  await btn("На весь экран").click();
  await p.locator(".mb-full").waitFor();
  assert.ok((await p.locator(".mb-full").boundingBox()).height >= 899);
  await btn("Выйти из полного экрана").click();
  await btn("Найти карточку").click();
  await p.locator(".mb-search input").fill("Первый");
  await p.keyboard.press("Enter");
  await p.locator(".mb-card.chosen.found").waitFor();
  await p.keyboard.press("Escape");
  for (const width of [1440, 1024, 768, 390, 320]) {
    await p.setViewportSize({ width, height: 850 });
    const picker = p.locator(".mb-maps [role=combobox]");
    await picker.click();
    await p.getByRole("option", { name: "Моя схема" }).waitFor();
    await p.keyboard.press("Escape");
    await p.waitForFunction(
      () => document.activeElement?.getAttribute("role") === "combobox",
    );
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.equal(await btn("Карточка").count(), 0);
    await node("Моя схема").dblclick();
    const status = dialog.getByRole("combobox");
    await status.click();
    const menu = await p.locator("dialog .choice-menu").boundingBox();
    assert.ok(menu.x >= 0 && menu.x + menu.width <= width);
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Escape");
    await p.waitForFunction(
      () => document.activeElement?.getAttribute("role") === "combobox",
    );

    const box = await dialog.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.height <= 850);
    await p.keyboard.press("Escape");
  }
  console.log("fullscreen, find and breakpoints OK");
  await p.setViewportSize({ width: 1280, height: 850 });
  const second = await open();
  await second.locator(".mb-maps [role=combobox]").click();
  await second.getByRole("option", { name: "Моя схема" }).click();
  await btn("Переименовать карту", second).click();
  await second.locator(".mb-board").waitFor();
  offline = true;
  await btn("Переименовать карту").click();
  await save("Личный проект");
  await p.locator(".mb-alert").waitFor();
  offline = false;
  await p.locator(".mb-alert button").click();
  await p.locator(".mb-status").filter({ hasText: "Сохранено" }).waitFor();
  await second.locator("dialog input").fill("Конфликт");
  await btn("Сохранить", second).click();
  await second
    .locator(".mb-alert")
    .filter({ hasText: "часть карты" })
    .waitFor();
  assert.equal(stored.maps[1].title, "Личный проект");
  await btn("Удалить карту").click();
  await btn("Удалить", dialog).click();
  await p.waitForFunction(
    () => document.querySelector(".mb-status")?.textContent === "Сохранено",
  );
  assert.equal(stored.maps.length, 1);
  assert.deepEqual(errors, []);
  console.log("retry, two-tab conflict and delete OK");
} finally {
  await browser.close();
}
