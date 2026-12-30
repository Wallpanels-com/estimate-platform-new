/** Synthetic HR UI: no site, credentials or candidate files are accessed. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const dom = new JSDOM('<div id="root"></div>', {
  url: "http://localhost:5190",
});
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLDialogElement",
  "Event",
  "MouseEvent",
  "Node",
  "FormData",
  "localStorage",
])
  globalThis[key] = dom.window[key];
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// Workflow assertions use reduced motion; enter/exit timing has its own regression test.
window.matchMedia = query => ({ matches: query.includes("reduced-motion: reduce") });
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
const dir = await mkdtemp(resolve(".local/hr-actions-ui-"));
try {
  const out = await build({
    stdin: {
      contents: `export{ScoreCells}from'./apps/frontend/src/components/MatchScore';export{MailTab}from'./apps/frontend/src/components/RecruitmentTools';export{telegramPhoneLink,telegramContactLink}from'./apps/frontend/src/lib/contactLinks';export{default as HR}from'./apps/frontend/src/pages/HR';export{LanguageProvider}from'./apps/frontend/src/lib/i18n';export{NoticeProvider}from'./apps/frontend/src/components/ui';export{QueryClient,QueryClientProvider}from'@tanstack/react-query';export{createElement,act}from'react';export{createRoot}from'react-dom/client';`,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    loader: { ".css": "empty" },
    packages: "external",
    platform: "node",
    format: "esm",
    jsx: "automatic",
    write: false,
    define: { "import.meta.env.VITE_API_ORIGIN": '""' },
  });
  await writeFile(resolve(dir, "app.mjs"), out.outputFiles[0].contents);
  const {
    HR, ScoreCells, MailTab,
    telegramPhoneLink,
    telegramContactLink,
    LanguageProvider,
    NoticeProvider,
    QueryClient,
    QueryClientProvider,
    createElement: h,
    act,
    createRoot,
  } = await import(pathToFileURL(resolve(dir, "app.mjs")));
  for (const [input, expected] of [
    ["+380 (67) 123-45-67", "https://t.me/+380671234567"],
    ["00380 67 123 45 67", "https://t.me/+380671234567"],
    ["p:+1 (305) 555-0100", "https://t.me/+13055550100"],
    ["380671234567", "https://t.me/+380671234567"],
    ["+7 777 123-45-67", "https://t.me/+77771234567"],
    ["", null],
    ["Hhjj", null],
    ["0671234567", null],
    ["87003593598", null],
    ["12345", null],
    ["+380671234567 ext 2", null],
    ["javascript:alert(1)", null],
    ["+380671234567?text=hello", null],
    ["+0123456789", null],
    ["+38067123456789012", null],
    ["+380671234567 / +13055550100", null],
  ])
    assert.equal(telegramPhoneLink(input), expected, input);
  assert.equal(
    telegramContactLink("+380000000000"),
    "tg://resolve?phone=380000000000",
  );
  assert.equal(
    telegramContactLink("+380000000000", "@example_user"),
    "https://t.me/example_user",
  );
  assert.equal(
    telegramContactLink("", "example_user"),
    "https://t.me/example_user",
  );
  assert.equal(telegramContactLink("javascript:bad", "bad/route"), null);
  for (const language of ["en", "ru"]) {
    localStorage.setItem("wallpanels.ui-language", language);
    let row = {
      id: "synthetic",
      name: "Example Candidate",
      email: "example@example.com",
      phone: "+380000000000",
      answers: {},
      source: "Synthetic",
      status: "interview",
      priority: false,
      hidden: false,
      notes: "Existing note",
      location: "Previously recorded location",
      location_verified: true,
      version: 1,
      updated_by: "Preview",
      updated_at: new Date().toISOString(),
      contact_flags: [],
      score: 20,
      coverage: 1,
      evidence: [
        { criterion: "english", short: "B2", answer: "B2", origin: "form", points: 20, maximum: 25 },
        { criterion: "us_market", short: "", answer: "", origin: "form", points: null, maximum: 25 },
      ],
    };
    const writes = [];
    const requests = [];
    let statuses = [{key:'new',name_en:'New candidate',name_ru:'Новый кандидат',version:1,count:0}, {key:'interview',name_en:'Interview',name_ru:'Собеседование',version:1,count:1}];
    let fail = false;
    let checkUnchanged = false, reused = 0;
    globalThis.fetch = async (path, options = {}) => {
      const url = new URL(path, "http://localhost");
      requests.push({url, options});
      let result;
      if (url.pathname.endsWith("/mail/synthetic")) {
        const letter = (id, state, created_at) => ({
          id, state, created_at, subject:id, recipient:row.email, body:"Example"
        });
        result = {
          sender: "hr@example.org", connected: true, inbox: true,
          items: [letter("third","sent","2026-12-16T16:00:00Z"),letter("first","sent","2026-12-15T23:06:00+02:00")],
          replies: [letter("second","received","2026-12-16T15:49:00+02:00")],
        };
      }
      else if (url.pathname.endsWith("/vacancies"))
        result = [{ id: "vacancy", name: "Example vacancy", count: 1 }];
      else if (url.pathname.endsWith('/statuses')) {
        if (options.method === 'POST') {
          const body=JSON.parse(options.body);
          result={...body,key:'custom',version:1,count:0};statuses.push(result);
        } else result=statuses;
      }
      else if (url.pathname.endsWith("/intake-fields")) result = JSON.parse(options.body).fields;
      else if (url.pathname.endsWith("/files")) result = [];
      else if (url.pathname.endsWith('/candidates') && options.method === 'POST') {
        const body=JSON.parse(options.body); row={...row,...body,id:'synthetic',version:1}; result=row;
      }
      else if (url.pathname.endsWith("/candidates")) {
        const visible =
          row.hidden === (url.searchParams.get("hidden") === "true");
        if (checkUnchanged && url.searchParams.get("known_page") === "initial") {
          reused++;
          result = { unchanged: true };
        } else result = {
          page_token: "initial",
          items: visible ? [row] : [],
          total: visible ? 1 : 0,
          page: 1,
          counts: {},
        };
      } else if (url.pathname.endsWith("/history")) result = [];
      else if (url.pathname.endsWith("/ai")) result = {enabled: false, review: null};
      else if (url.pathname.endsWith("/quick")) {
        const body = JSON.parse(options.body);
        writes.push(body);
        if (fail)
          return new Response(JSON.stringify({ detail: "Concurrent edit" }), {
            status: 409,
          });
        assert.equal(body.version, row.version);
        row = { ...row, ...body, version: row.version + 1 };
        result = row;
      } else if (
        url.pathname.endsWith("/candidates/synthetic") &&
        options.method === "PATCH"
      ) {
        const body = JSON.parse(options.body);
        assert.equal(body.location, "Previously recorded location");
        assert.equal(body.location_verified, true);
        assert.equal(body.version, row.version);
        row = {
          ...row,
          ...body,
          telegram_username: body.telegram_username?.replace(/^@/, "") || null,
          version: row.version + 1,
        };
        result = row;
      } else throw new Error(`Unexpected request ${path}`);
      return new Response(JSON.stringify(result), {
        headers: { "Content-Type": "application/json" },
      });
    };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    const root = createRoot(document.getElementById("root"));
    const settle = async () => {
      for (let i = 0; i < 5; i++)
        await act(async () => new Promise((r) => setTimeout(r, 10)));
    };
    const button = (label) =>
      [...document.querySelectorAll("button")].find(
        (b) =>
          b.getAttribute("aria-label") === label ||
          b.textContent.trim() === label,
      );
    const click = async (label) => {
      assert.ok(button(label), label);
      await act(async () => button(label).click());
      await settle();
    };
    const unloadBlocked = () =>
      !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    const checkDraft = async (field, next) => {
      const dialog = field.closest("dialog");
      let prompts = 0;
      const confirm = window.confirm;
      window.confirm = () => { prompts++; return false; };
      try {
        // Chromium can target the dialog when a selection ends on its backdrop.
        const outside = { bubbles: true, clientX: -40, clientY: 60 };
        const drag = async () => act(async () => {
          field.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
          dialog.dispatchEvent(new MouseEvent("pointerup", outside));
          dialog.dispatchEvent(new MouseEvent("click", outside));
        });
        await drag();
        assert.ok(dialog.open, "Selecting text before the first change must not close the form");
        await act(async () => {
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, next);
          field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await drag();
        assert.equal(prompts, 0, "Selection must never prompt to discard");
        assert.ok(unloadBlocked(), "Warn about reload while editing");
        await act(async () => dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
        await act(async () => dialog.querySelector("header button").click());
        await act(async () => dialog.querySelector(".modal-footer button[type=button]").click());
        assert.equal(prompts, 3, "Escape, close and cancel must all protect unsaved work");
        assert.ok(dialog.open && field.isConnected);
        assert.equal(field.value, next);
      } finally {
        window.confirm = confirm;
      }
    };
    const columns = [
      {score: 89, evidence: [
        {criterion:"english",short:"B1",points:12},
        {criterion:"experience",short:"range",answer:"от_3_до_5_лет",months:36,points:15},
      ]},
      {score: 0, evidence: [], unscored: [
        {criterion:"english",short:"B2+"},
        {criterion:"experience",short:"dates",months:20},
      ]},
      {score:null,evidence:[{criterion:"drawings",short:"practice",points:12}]},
      {score:30,evidence:[{criterion:"english",short:"—",points:0,answer:"Понимаю_английский,_но_не_говорю_свободно"}]},
      {score:null,evidence:[{criterion:"english",short:"",points:null,answer:"Читаю со словарём"}]},
      {score:null,evidence:[],unscored:[{criterion:"english",short:"Advanced",answer:"Свободное владение"}]},
      {score:50,evidence:[{criterion:"english",short:"B2+",answer:"Общаюсь с клиентами (B2+)"}]},
    ];
    await act(async () => root.render(
      h(LanguageProvider, null,
        h(QueryClientProvider,{client},h(NoticeProvider,null,
          h("table",null,h("tbody",null,columns.map((candidate,key)=>
            h("tr",{key},h(ScoreCells,{candidate}))))),
          h(MailTab,{candidate:row,active:true,vacancy:"Example"}),
        )),
      ),
    ));
    await settle();
    assert.deepEqual([...document.querySelectorAll("tr")].map(tr=>
      [...tr.cells].map(cell=>cell.textContent)),[
      ["89/100","B1",language==="ru"?"3–5 лет":"3–5 yr"],
      ["0/100","B2+",language==="ru"?"1 год 8 мес.":"1 yr 8 mo"],
      ["—","—","—"],
      ["30/100","Понимаю английский, но не говорю свободно","—"],
      ["—","Читаю со словарём","—"],
      ["—","Свободное владение","—"],
      ["50/100","B2+","—"]
    ]);
    const thread=[...document.querySelectorAll(".mail-entry .mail-subject")];
    assert.deepEqual(thread.map(el=>el.textContent),["first","second","third"]);
    assert.ok(thread[1].closest(".mail-entry").querySelector(".mail-read"), "Incoming message stays unread");
    assert.ok(requests.every(r=>!r.options.method || r.options.method==="GET"));
    await act(async () =>
      root.render(
        h(
          LanguageProvider,
          null,
          h(QueryClientProvider, { client }, h(NoticeProvider, null, h(HR))),
        ),
      ),
    );
    await settle();
    const labels =
      language === "ru"
        ? [
            "В приоритет",
            "Убрать приоритет",
            "Заметка о кандидате",
            "Скрыть кандидата",
            "Скрытые",
            "Вернуть кандидата",
            "Кандидаты",
          ]
        : [
            "Prioritize candidate",
            "Remove candidate priority",
            "Candidate note",
            "Hide candidate",
            "Hidden candidates",
            "Restore candidate",
            "Visible candidates",
          ];
    checkUnchanged = true;
    await act(async () => { await client.invalidateQueries({queryKey:["hr-candidates"]}); });
    await settle();
    assert.equal(reused, 1, "An unchanged response reuses the current page");
    checkUnchanged = false;
    assert.equal(document.querySelectorAll(".hr-row-actions button").length, 3);
    assert.ok(
      [...document.querySelectorAll(".hr-row-actions button")].every(
        (b) => !b.hasAttribute("title"),
      ),
    );
    assert.equal(document.querySelector(".hr-telegram"), null);
    assert.equal(document.querySelector(".hr-telegram-web"), null);
    let copiedContact = "";
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async value => { copiedContact = value; } }, configurable: true });
    await click(language === "ru" ? "Скопировать телефон +380000000000" : "Copy phone +380000000000");
    assert.equal(copiedContact, "+380000000000");
    await click(language === "ru" ? "Скопировать почту example@example.com" : "Copy email example@example.com");
    assert.equal(copiedContact, "example@example.com");
    assert.equal(writes.length, 0); // Copying a contact never changes the candidate.
    assert.equal(document.querySelector('.hr-sort-note'),null);
    assert.equal(document.querySelector('.hr-updated'),null);
    assert.equal(document.querySelector('tbody .hr-number').textContent,'1');
    assert.ok(document.querySelector('.hr-pagination .hr-page-size'));
    assert.ok(!document.querySelector('.hr-toolbar .hr-page-size'));
    await click(language==='ru'?'Фильтры':'Filters');
    assert.equal(document.querySelectorAll('.hr-filter-panel .field').length,6);
    const minScore=document.querySelector('.hr-filter-panel input[type="number"]');
    await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(minScore,'80');minScore.dispatchEvent(new Event('input',{bubbles:true}));});
    await settle();
    assert.ok(requests.some(r=>r.url.searchParams.get('score_min')==='80'));
    await click(language==='ru'?'Сбросить фильтры':'Clear filters');
    await click(language==='ru'?'Управление статусами':'Manage statuses');
    await click(language==='ru'?'Добавить статус':'Add status');
    const statusInputs=document.querySelectorAll('.hr-status-manager input');
    await act(async()=>{for(const [i,value] of ['Portfolio ready','Портфолио получено'].entries()){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(statusInputs[i],value);statusInputs[i].dispatchEvent(new Event('input',{bubbles:true}));}});
    await act(async()=>document.querySelector('.hr-status-manager form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
    await settle();
    assert.ok(document.querySelector('.hr-status-list').textContent.includes(language==='ru'?'Портфолио получено':'Portfolio ready'));
    await click(language==='ru'?'Закрыть':'Close');
    await click(labels[0]);
    assert.ok(row.priority);
    assert.deepEqual(Object.keys(writes[0]).sort(), ["priority", "version"]);
    await click(labels[2]);
    assert.equal(
      document.querySelector("textarea[name=notes]").value,
      "Existing note",
    );
    assert.equal(
      document.activeElement,
      document.querySelector("textarea[name=notes]"),
    );
    assert.equal(document.querySelector('input[name="location"]'), null);
    await checkDraft(document.querySelector("textarea[name=notes]"), "Existing");
    const scorePanel = document.querySelector(".rc-score-detail");
    await act(async () => scorePanel.querySelector("summary").click());
    const pencils = scorePanel.querySelectorAll(".rc-edit-fact");
    assert.equal(pencils.length, 2);
    const correct = async (index, value) => {
      await act(async () => pencils[index].click());
      const input = scorePanel.querySelector("select");
      await act(async () => {
        input.value = value;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    await correct(0, "C1");
    await correct(1, "under_year");
    assert.match(scorePanel.querySelector("summary").textContent, /35\/100/);
    await act(async () => scorePanel.querySelector(".rc-fact-actions button").click());
    assert.match(scorePanel.querySelector("summary").textContent, /25\/100/);
    assert.equal(
      document.querySelector('input[name="location_verified"]'),
      null,
    );
    await act(async()=>{const input=document.querySelector('input[name="telegram_username"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'@example_user');input.dispatchEvent(new Event('input',{bubbles:true}));});
    await act(async () =>
      document
        .querySelector("dialog form")
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    await settle();
    assert.equal(document.querySelector("dialog"), null);
    assert.equal(row.notes, "Existing");
    assert.equal(unloadBlocked(), false);
    assert.equal(row.location, "Previously recorded location");
    assert.equal(row.location_verified, true);
    assert.equal(row.telegram_username, "example_user");
    assert.deepEqual(row.score_overrides, { english: "C1" });
    assert.equal(document.querySelector(".hr-telegram"), null);
    assert.equal(document.querySelector(".hr-telegram-web"), null);
    fail = true;
    await click(labels[3]);
    assert.equal(row.hidden, false);
    assert.ok(document.querySelector(".hr-name"));
    fail = false;
    await click(labels[3]);
    assert.equal(row.hidden, true);
    assert.ok(!document.querySelector(".hr-name"));
    assert.equal(row.status, "interview");
    assert.equal(row.notes, "Existing");
    await click(labels[4]);
    assert.ok(document.querySelector(".hr-name"));
    await click(labels[5]);
    assert.equal(row.hidden, false);
    assert.ok(row.priority);
    assert.equal(row.status, "interview");
    await click(labels[6]);
    assert.ok(document.querySelector(".hr-name"));
    await click(labels[1]);
    assert.equal(row.priority, false);
    await click(language==='ru'?'Добавить кандидата':'Add candidate');
    assert.ok(document.querySelector('.hr-create-candidate'));
    await checkDraft(document.querySelector('.hr-create-candidate [name=name]'), "Draft candidate");
    client.setQueryData(["hr-vacancies", undefined], (jobs) =>
      [{ id: "other", name: "Other vacancy", count: 0 }, ...jobs]);
    await settle();
    assert.equal(document.querySelector('.hr-create-candidate [name=name]').value, "Draft candidate");
    await click(language==='ru'?'Импорт Work.ua':'Import Work.ua');
    assert.ok(document.querySelector('input[accept=".zip"]'));
    await click(language==='ru'?'Назад':'Back');
    await click(language==='ru'?'Настроить поля':'Edit fields');
    await click(language==='ru'?'Скрыть Чертежи':'Hide Technical drawings');
    await click(language==='ru'?'Добавить поле':'Add field');
    assert.equal(document.querySelectorAll("dialog[open]").length,1);
    assert.ok(document.querySelector("input[name=name]"));
    const fieldInput=document.querySelector(".cv-config-label input");
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(fieldInput,'Portfolio');
      fieldInput.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await click(language==='ru'?'Сохранить поля':'Save fields');
    assert.ok(!document.querySelector('input[name=drawings]'));
    assert.ok(document.querySelector('input[name^="field_"]'));
    assert.ok(document.querySelector('textarea[name=experience]'));
    await act(async()=>{for(const [name,value] of [['name','Manual UI person'],['email','manual@example.com']]){const input=document.querySelector('.hr-create-candidate [name="'+name+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}});
    await act(async()=>document.querySelector('.hr-create-candidate form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
    await settle();
    assert.equal(row.name,'Manual UI person');
    assert.ok(requests.some(r => r.options.method === "POST" && r.url.pathname.endsWith("/vacancies/vacancy/candidates")));
    assert.equal(unloadBlocked(), false);
    assert.ok(document.querySelector('.hr-review-modal'));
    assert.ok(document.querySelector('.hr-candidate-contact .hr-card-priority'));
    assert.ok(!document.querySelector('.hr-review-modal .hr-source'));
    assert.ok(document.querySelector('.cv-library'));
    assert.equal(document.querySelector('.hr-create-candidate'),null);
    await act(async () => root.unmount());
    client.clear();
    document.getElementById("root").innerHTML = "";
  }
  console.log(
    "HR actions UI passed: EN/RU star, note focus, hide/restore, no tooltips, conflict recovery and preserved stage/notes, retained location data, and one-click contact copying with no Telegram links.",
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
