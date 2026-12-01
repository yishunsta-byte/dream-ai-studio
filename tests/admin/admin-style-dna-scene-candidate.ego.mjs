/* global taskSpace, window, document, console, setTimeout, Event, sessionStorage, performance, location */
import assert from "node:assert/strict";
// P2-02 A2 '장면 후보로 등록' 화면(Backend 확정 DTO 53100cc0, 합성 응답). admin-hub-fixture-run.mjs 루프백 주소, ?page=style-dna-panel.
// 합성 서버에는 이 경로들이 없어서 문서 시작 스크립트로 앱의 fetch 대역(window.fetch 대입)을 한 겹 감싼다(계약 대조안 p2-02-scene-candidate-contract §2·§3 흉내):
//  - GET /api/projects → 쇼핑 쇼츠(열림)·주제 쇼츠(장면 제작 단계 닫힘)·블로그(장면 제작 없음)
//  - GET /api/projects/{id}/scenes → 장면 2개(장면 1은 고른 결과 버전 1). P3(가을 주제 쇼츠, 열림)은 장면 1개(S3)
//    __scene.hold[projectId] = true면 그 장면 응답을 window.__scene.release[projectId]()를 부를 때까지 붙잡는다(늦은 응답 흉내).
//  - POST /api/admin/style-dna/{record}/tests/{test}/scene-candidate → 같은 요청 번호는 replayed, 같은 시험·장면은 existing, 새 짝은 created(버전 증가).
//    성공 본문은 확정 DTO대로 requestId·recordId·testId·projectId·sceneId를 함께 돌려준다(소문자).
//    __scene.queue: lost(처리하고 503), original_missing·stale·asset_not_ready(409), notfound(404),
//    in_progress_same(같은 번호로 409 in_progress, 처리 안 함), in_progress_other(다른 열린 요청 번호로 409 in_progress).
// 확인: 단추는 패널만 연다(POST 0), 장면 제작 메뉴만 보임, 닫힌 프로젝트 잠금, 장면·동의 전 등록 잠금, 등록 본문(UUIDv7·authorized·개정·장면),
//   created → existing, 응답 모름 → 같은 번호로만 다시 확인(패널을 닫았다 열어도 유지, 그동안 새 등록 잠금) → replayed,
//   original_missing·stale 안내와 장면 다시 읽기, 이전 결과 수 유지, 각 폭 가로 넘침 0·외부 요청 0.
const base = globalThis.FIXTURE_ORIGIN;
const out = globalThis.FIXTURE_OUTPUT_DIR ?? ".";
assert.match(base ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
const task = await taskSpace("Style DNA scene candidate " + Date.now());
const page = task.page("p1");
const R = "#admin-style-dna";
const TS = `document.querySelector("${R} [aria-label='결과 테스트']")`;
const FORM = `(${TS}).querySelector("form[aria-label='추론 및 생성 설정']")`;
const PANEL = `(${TS}).querySelector("[aria-label='장면 후보로 등록']")`;
const RUN = "공정 시작 (이미지 1장 합성)";
const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (fn, label, arg = null) => { for (let i = 0; i < 100; i++) { if (await page.evaluate(fn, arg).catch(() => false)) return; await settle(100); } throw new Error("timeout " + label); };
const mark = async (expression, key) => {
  await page.evaluate(`(${expression}).setAttribute("data-press", "")`);
  await page.focus("[data-press]"); await page.keyboard.press(key);
  await page.evaluate(() => document.querySelector("[data-press]")?.removeAttribute("data-press")); await settle(250);
};
const press = (text, scope = `document.querySelector("${R}")`) =>
  mark(`[...(${scope}).querySelectorAll("button")].find((item) => item.textContent.trim() === ${JSON.stringify(text)})`, "Enter");
const typeInto = (expression, value) => page.evaluate(([expression, value]) => {
  const input = eval(expression);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set.call(input, value);
  input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
}, [expression, value]);
const check = (expression) => page.evaluate((expression) => { const box = eval(expression); if (!box.checked) box.click(); }, expression);

const P1 = "0190c0c0-0000-7000-8000-0000000000a1", P2 = "0190c0c0-0000-7000-8000-0000000000a2";
const S1 = "0190c0c0-0000-7000-8000-0000000000c1", S2 = "0190c0c0-0000-7000-8000-0000000000c2";
const P3 = "0190c0c0-0000-7000-8000-0000000000a3", S3 = "0190c0c0-0000-7000-8000-0000000000c3";
const wrapper = String.raw`(() => {
  const P1 = ${JSON.stringify(P1)}, P2 = ${JSON.stringify(P2)}, S1 = ${JSON.stringify(S1)}, S2 = ${JSON.stringify(S2)};
  const P3 = ${JSON.stringify(P3)}, S3 = ${JSON.stringify(S3)};
  const S = window.__scene = { scenesQueue: [], sceneHolds: [], releaseScenes: () => S.sceneHolds.shift()?.(), projectsQueue: [], releaseProjects: null, queue: [], log: [], rev: { [P1]: 4, [P2]: 2, [P3]: 7 }, done: {}, pairs: {}, versions: { [S1]: 1, [S2]: 0, [S3]: 0 }, hold: {}, release: {} };
  const json = (value, status) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
  const plan = "0190c0c0-0000-7000-8000-0000000000e1";
  const version = (n, scene) => ({ id: "0190c0c0-0000-7000-8000-000000" + scene.slice(-2) + "0" + String(n).padStart(3, "0"), version: n, kind: "image", status: "succeeded",
    origin: "direct", planId: plan, resultAssetId: null, createdAt: "2026-11-28T00:00:00.000Z" });
  const view = (id) => ({ projectId: id, revision: S.rev[id], approvedPlanId: plan, approvedPlanVersion: 1,
    stages: { plan: "approved", produce: id === P2 ? "approved" : "in_progress" },
    scenes: id === P3 ? [{ id: S3, position: 1, selectedVersionId: null, selectedVersion: null, recentVersions: [], olderCursor: null }] : [{ id: S1, position: 1, selectedVersionId: version(1, S1).id, selectedVersion: version(1, S1), recentVersions: [version(1, S1)], olderCursor: null },
      { id: S2, position: 2, selectedVersionId: null, selectedVersion: null, recentVersions: [], olderCursor: null }] });
  let inner;
  const wrapped = async (raw, init = {}) => {
    const url = new URL(typeof raw === "string" ? raw : raw.url, location.origin);
    const method = (init.method ?? "GET").toUpperCase();
    if (url.pathname === "/api/projects" && method === "GET") {
      S.log.push({ method, path: url.pathname });
      // 목록 실패 흉내: "503"은 바로 503, "hold503"은 releaseProjects()를 부를 때까지 붙잡았다가 503(다시 불러오기 중 중복 누름 확인용)
      const fault = S.projectsQueue.shift();
      if (fault === "hold503") await new Promise((resolve) => { S.releaseProjects = resolve; });
      if (fault === "401") return json({ error: "로그인이 필요해요." }, 401);
      if (fault) return json({ error: "프로젝트를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.", code: "PROJECT_READ_UNAVAILABLE" }, 503);
      return json([{ id: P1, title: "봄 신상 쇼핑 쇼츠", menuId: "shopping-shorts", menuLabel: "쇼핑 쇼츠" },
        { id: P2, title: "마감된 주제 쇼츠", menuId: "topic-shorts", menuLabel: "주제 쇼츠" }, { id: P3, title: "가을 주제 쇼츠", menuId: "topic-shorts", menuLabel: "주제 쇼츠" }, { id: "legacy-blog-1", title: "블로그 글", menuId: "blog", menuLabel: "블로그" }], 200);
    }
    const scenes = url.pathname.match(/^\/api\/projects\/([^/]+)\/scenes$/);
    if (scenes && method === "GET") {
      S.log.push({ method, path: url.pathname });
      const id = scenes[1];
      // 장면 목록 실패 흉내: "503"(unlinked)·"500"(failed)은 바로, "hold503"은 releaseScenes()까지 붙잡았다가 503
      const sceneFault = S.scenesQueue.shift();
      if (sceneFault === "hold503") await new Promise((resolve) => { S.sceneHolds.push(resolve); });
      if (["401", "403", "404", "422"].includes(sceneFault)) return json({ code: "fault" }, Number(sceneFault));
      if (sceneFault) return json({ code: "fault" }, sceneFault === "500" ? 500 : 503);
      if (S.hold[id]) { delete S.hold[id]; await new Promise((resolve) => { S.release[id] = resolve; }); S.log.push({ method: "LATE", path: url.pathname }); }
      return json(view(id), 200);
    }
    const candidate = url.pathname.match(/^\/api\/admin\/style-dna\/([^/]+)\/tests\/([^/]+)\/scene-candidate$/);
    if (candidate && method === "POST") {
      const body = JSON.parse(String(init.body));
      S.log.push({ method, path: url.pathname, body });
      const step = S.queue.shift() ?? "ok";
      if (step === "original_missing") return json({ code: "original_missing" }, 409);
      if (step === "notfound") return json({ code: "not_found" }, 404);
      if (step === "asset_not_ready") return json({ code: "asset_not_ready" }, 409);
      if (step === "in_progress_same") return json({ code: "in_progress", requestId: body.requestId.toLowerCase() }, 409);
      if (step === "in_progress_other") return json({ code: "in_progress", requestId: "0190c0c0-0000-7000-8000-0000000000ee" }, 409);
      if (step === "stale") { S.rev[body.projectId] += 1; return json({ code: "stale_project_revision" }, 409); }
      // 서버 기대 순서(Master msg_824206fc925b): 완료한 같은 번호는 그대로 재생 → 새 요청은 프로젝트(404)·수정 번호(409)를 먼저 보고 → 같은 시험·장면이면 existing.
      const pair = candidate[2] + ":" + body.sceneId;
      let reply;
      if (S.done[body.requestId]) reply = { ...S.done[body.requestId], outcome: "replayed" };
      else if (!Object.hasOwn(S.rev, body.projectId)) return json({ code: "not_found" }, 404);
      else if (body.projectRevision !== S.rev[body.projectId]) return json({ code: "stale_project_revision" }, 409);
      else if (S.pairs[pair]) reply = { ...S.pairs[pair], outcome: "existing" };
      else {
        S.versions[body.sceneId] += 1;
        const n = S.versions[body.sceneId];
        reply = { outcome: "created", assetId: "0190c0c0-0000-7000-8000-0000000000f" + Object.keys(S.pairs).length, versionId: version(n, body.sceneId).id, version: n };
        S.pairs[pair] = reply;
      }
      S.done[body.requestId] = reply;
      if (step === "lost") return json({ code: "storage_unavailable" }, 503);
      const ids = { requestId: body.requestId.toLowerCase(), recordId: candidate[1], testId: candidate[2], projectId: body.projectId.toLowerCase(), sceneId: body.sceneId.toLowerCase() };
      return json({ ...ids, ...reply }, reply.outcome === "created" ? 201 : 200);
    }
    return inner(raw, init);
  };
  Object.defineProperty(window, "fetch", { configurable: true, get: () => inner ? wrapped : undefined, set: (value) => { inner = value; } });
})();`;
await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: wrapper });

const open = async (query) => {
  await page.goto("about:blank");
  await page.goto(`${base}/admin?page=style-dna-panel&${query}${R}`);
  await until((R) => { const s = document.querySelector(R); const lib = s?.querySelector("[aria-label='보관함'] h4")?.closest("section");
    return !!s?.querySelector("[aria-label='이미지 스타일 분석기'] form") || (!!lib && !/불러오는 중/.test(lib.textContent)); }, "entry", R);
  await page.evaluate((R) => { const s = document.querySelector(R); if (!s.querySelector("[aria-label='이미지 스타일 분석기'] form")) s.querySelector("[aria-label='Style DNA 단계'] button").click(); }, R);
  await until((R) => !!document.querySelector(`${R} [aria-label='이미지 스타일 분석기'] form`), "studio", R);
  await until((R) => !/확인하는 중/.test(document.querySelector(R).innerText), "settings", R);
};
const analyze = async () => {
  const ST = `document.querySelector("${R} [aria-label='이미지 스타일 분석기']")`;
  await mark(`[...(${ST}).querySelectorAll("label")].find((label) => label.textContent.trim() === "HTTPS 주소").querySelector("input")`, "Space");
  await typeInto(`(${ST}).querySelector("input[type=url]")`, "https://images.example.com/city.png");
  await press("이미지 시퀀싱 시작", ST);
  await until((ST) => /Dusk City Portrait/.test(eval(ST).textContent), "analyzed", ST);
  await press("3. 결과 테스트");
  await until((TS) => !!eval(TS), "test stage", TS);
};
const log = () => page.evaluate(() => window.__scene.log.map((row) => ({ ...row })));
const posts = async () => (await log()).filter((row) => row.method === "POST");
const panel = () => page.evaluate((PANEL) => {
  const box = eval(PANEL);
  if (!box) return null;
  const selects = [...box.querySelectorAll("select")];
  const buttons = [...box.querySelectorAll("button")].map((button) => [button.textContent.trim(), button.disabled]);
  return {
    projects: selects[0] ? [...selects[0].options].map((option) => option.textContent) : null,
    scenes: selects[1] ? [...selects[1].options].map((option) => option.textContent) : null,
    sceneDisabled: selects[1]?.disabled ?? null,
    consent: box.querySelector("input[type=checkbox]") ? [box.querySelector("input[type=checkbox]").disabled, box.querySelector("input[type=checkbox]").checked] : null,
    register: buttons.find(([text]) => text === "장면 후보로 등록")?.[1] ?? null,
    recheck: buttons.find(([text]) => text === "결과 다시 확인")?.[1] ?? null,
    alerts: [...box.querySelectorAll("[role=alert]")].map((node) => node.textContent),
    status: [...box.querySelectorAll("[role=status]")].map((node) => node.textContent),
    link: box.querySelector("a")?.getAttribute("href") ?? null,
    text: box.innerText,
  };
}, PANEL);
const tests = () => page.evaluate((TS) => eval(TS).querySelectorAll("[aria-label='시험 기록'] li").length, TS);
const PROJECT = `(${PANEL}).querySelectorAll("select")[0]`;
const SCENE = `(${PANEL}).querySelectorAll("select")[1]`;
const CONSENT = `(${PANEL}).querySelector("input[type=checkbox]")`;
const register = async (count, label) => {
  await press("장면 후보로 등록", PANEL);
  await until(([n]) => window.__scene.log.filter((row) => row.method === "POST").length >= n && !/등록하고 있어요|확인하고 있어요/.test(document.body.innerText), label, [count]);
  await settle(200);
};
const results = [];
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await page.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await page.evaluate(() => sessionStorage.clear());
    await open(`styleDnaReport=1&styleDnaSeed=1&w=${width}`);
    await analyze();
    await typeInto(`(${FORM}).querySelector("textarea")`, "a dog under street lights");
    await press(RUN, FORM);
    await until((TS) => !!eval(TS).querySelector("[aria-label='색감 일치율']") && !/시험 이미지 생성 중이에요/.test(document.body.innerText), "gemini result", TS);
    const kept = await tests();

    console.log("STEP 0 프로젝트 목록 503: 안내·다시 불러오기, 중복 누름 1회, 초점 " + width);
    await page.evaluate(() => { window.__scene.projectsQueue = ["503", "hold503"]; });
    const gets = () => page.evaluate(() => window.__scene.log.filter((row) => row.method === "GET" && row.path === "/api/projects").length);
    const RETRY = `[...(${PANEL}).querySelectorAll("button")].find((b) => b.textContent.trim() === "프로젝트 목록 다시 불러오기")`;
    const g0 = await gets();
    await press("장면 후보로 등록", TS);
    await until(([PANEL, RETRY]) => !!eval(PANEL) && !!eval(RETRY), "retry button", [PANEL, RETRY]);
    let f = await panel();
    assert.match(f.text, /프로젝트 목록을 불러오지 못했어요\. 잠시 뒤 다시 불러와 주세요\./);
    assert.deepEqual([f.register, f.consent[0]], [true, true], "목록 실패: 등록·동의 잠금");
    assert.equal(await page.evaluate((PROJECT) => eval(PROJECT).disabled, PROJECT), true, "목록 실패: 프로젝트 칸 잠금");
    await press("프로젝트 목록 다시 불러오기", PANEL);
    await until((PANEL) => /다시 불러오고 있어요/.test(eval(PANEL).innerText), "reloading", PANEL);
    assert.equal(await page.evaluate((RETRY) => eval(RETRY).getAttribute("aria-busy"), RETRY), "true");
    // aria-disabled 단추는 ego가 초점을 주지 않아(입력 불가로 봄) 화면 안 클릭으로 두 번 더 누른다. 제품은 읽는 동안 누름을 무시해야 한다.
    await page.evaluate((RETRY) => { eval(RETRY).click(); eval(RETRY).click(); return null; }, RETRY);
    await settle(250);
    assert.equal(await gets(), g0 + 2, "읽는 동안 다시 눌러도 목록 GET은 한 번");
    await page.evaluate(() => window.__scene.releaseProjects());
    await until((PANEL) => /불러오지 못했어요/.test(eval(PANEL).innerText), "second failure", PANEL);
    await settle(200);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), "프로젝트 목록 다시 불러오기", "또 실패하면 단추에 초점");
    await press("프로젝트 목록 다시 불러오기", PANEL);
    await until((PROJECT) => !eval(PROJECT).disabled, "list ok", PROJECT);
    await settle(200);
    assert.equal(await page.evaluate((PROJECT) => document.activeElement === eval(PROJECT), PROJECT), true, "성공하면 프로젝트 칸으로 초점");
    assert.equal(await page.evaluate((RETRY) => !eval(RETRY), RETRY), true, "성공하면 다시 불러오기 단추 사라짐");
    assert.deepEqual([await gets(), await posts()], [g0 + 3, []], "목록 GET 3회, 등록 POST 0");
    assert.deepEqual((await panel()).projects.slice(0, 2), ["프로젝트를 고르세요", "봄 신상 쇼핑 쇼츠 · 쇼핑 쇼츠"]);
    await mark(`[...(${PANEL}).querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "장면 후보 등록 닫기")`, "Enter");
    await until((PANEL) => !eval(PANEL), "panel closed", PANEL);

    console.log("STEP 0b 503 뒤 다시 불러오기에서 401: 로그인 안내에 초점(패널 안), POST 0 " + width);
    await page.evaluate(() => { window.__scene.projectsQueue = ["503", "401"]; });
    const g1 = await gets();
    await press("장면 후보로 등록", TS);
    await until(([PANEL, RETRY]) => !!eval(PANEL) && !!eval(RETRY), "retry button 0b", [PANEL, RETRY]);
    await press("프로젝트 목록 다시 불러오기", PANEL);
    await until((PANEL) => /로그인이 끝났어요\. 다시 로그인해 주세요\./.test(eval(PANEL).innerText), "login after retry", PANEL);
    await settle(200);
    const lf = await page.evaluate((PANEL) => { const a = document.activeElement; return { inPanel: eval(PANEL).contains(a), text: a?.textContent.trim() ?? "", role: a?.getAttribute("role") ?? null }; }, PANEL);
    assert.deepEqual(lf, { inPanel: true, text: "로그인이 끝났어요. 다시 로그인해 주세요.", role: "alert" }, "401이면 로그인 안내에 초점");
    assert.equal(await page.evaluate((RETRY) => !eval(RETRY), RETRY), true, "401이면 다시 불러오기 단추 없음");
    assert.deepEqual([await gets(), await posts()], [g1 + 2, []], "목록 GET 2회, 등록 POST 0");
    await mark(`[...(${PANEL}).querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "장면 후보 등록 닫기")`, "Enter");
    await until((PANEL) => !eval(PANEL), "panel closed 0b", PANEL);

    console.log("STEP 0c 장면 목록 실패: 다시 불러오기, 중복 누름 1회, 초점, 프로젝트 바꾸면 늦은 응답 버림, POST 0 " + width);
    const sceneGets = () => page.evaluate(() => window.__scene.log.filter((row) => row.method === "GET" && /\/scenes$/.test(row.path)).length);
    const SRETRY = `[...(${PANEL}).querySelectorAll("button")].find((b) => b.textContent.trim() === "장면 목록 다시 불러오기")`;
    await page.evaluate(() => { window.__scene.scenesQueue = ["503"]; });
    await press("장면 후보로 등록", TS);
    await until((PANEL) => !!eval(PANEL) && !eval(PANEL).querySelector("select").disabled, "panel 0c", PANEL);
    const s0 = await sceneGets();
    await typeInto(PROJECT, P1);
    await until((SRETRY) => !!eval(SRETRY), "scene retry", SRETRY);
    assert.match((await panel()).text, /장면 정보를 지금 불러올 수 없어요\. 잠시 뒤 다시 불러와 주세요\./);
    assert.deepEqual([(await panel()).register, (await panel()).consent[0]], [true, true], "장면 실패: 등록·동의 잠금");
    await page.evaluate(() => { window.__scene.scenesQueue = ["hold503", "500"]; });
    await press("장면 목록 다시 불러오기", PANEL);
    await until((PANEL) => /장면 목록을 다시 불러오고 있어요/.test(eval(PANEL).innerText), "scene reloading", PANEL);
    await page.evaluate((SRETRY) => { eval(SRETRY).click(); eval(SRETRY).click(); return null; }, SRETRY);
    await settle(250);
    assert.equal(await sceneGets(), s0 + 2, "읽는 동안 다시 눌러도 장면 GET은 한 번");
    await page.evaluate(() => window.__scene.releaseScenes());
    await until((PANEL) => /장면 정보를 지금 불러올 수 없어요/.test(eval(PANEL).innerText), "scene second failure", PANEL);
    await settle(200);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), "장면 목록 다시 불러오기", "또 실패하면 단추에 초점");
    await press("장면 목록 다시 불러오기", PANEL);
    await until((PANEL) => /장면 목록을 읽지 못했어요\./.test(eval(PANEL).innerText), "scene failed 500", PANEL);
    await settle(200);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), "장면 목록 다시 불러오기", "failed에도 단추에 초점");
    // 다시 읽는 중에 다른 프로젝트(P3)로 바꾸면, 늦게 온 P1 실패 응답은 P3 장면 화면을 덮지 못한다
    await page.evaluate(() => { window.__scene.scenesQueue = ["hold503"]; });
    await press("장면 목록 다시 불러오기", PANEL);
    await until((PANEL) => /장면 목록을 다시 불러오고 있어요/.test(eval(PANEL).innerText), "scene reloading 2", PANEL);
    await typeInto(PROJECT, P3);
    await until((SCENE) => !!eval(SCENE) && !eval(SCENE).disabled, "P3 scenes", SCENE);
    await page.evaluate(() => window.__scene.releaseScenes());
    await settle(400);
    let sv = await panel();
    assert.equal(await page.evaluate((SRETRY) => !eval(SRETRY), SRETRY), true, "늦은 P1 실패가 와도 P3 화면에 다시 불러오기 단추 없음");
    assert.equal(await page.evaluate((SCENE) => eval(SCENE).disabled, SCENE), false, "P3 장면 칸 유지");
    assert.doesNotMatch(sv.text, /장면 정보를 지금 불러올 수 없어요/);
    // 성공 초점: P1로 돌아가 503 → 다시 불러오기 200이면 장면 칸으로
    await page.evaluate(() => { window.__scene.scenesQueue = ["503"]; });
    await typeInto(PROJECT, P1);
    await until((SRETRY) => !!eval(SRETRY), "scene retry 3", SRETRY);
    await press("장면 목록 다시 불러오기", PANEL);
    await until((SCENE) => !!eval(SCENE) && !eval(SCENE).disabled, "P1 scenes ok", SCENE);
    await settle(200);
    assert.equal(await page.evaluate((SCENE) => document.activeElement === eval(SCENE), SCENE), true, "성공하면 장면 칸으로 초점");
    // A(P1) 다시 불러오기를 붙잡은 채 B(P3)로 바꾸고 B 첫 장면 읽기가 503: B 단추는 '읽는 중'을 물려받지 않고 바로 다시 읽는다.
    // 늦게 끝난 A 응답은 B의 '읽는 중' 표시를 풀지 않는다(Tester msg_661f101ebb8e).
    await typeInto(PROJECT, P3);
    await until((SCENE) => !!eval(SCENE) && !eval(SCENE).disabled, "P3 before race", SCENE);
    await page.evaluate(() => { window.__scene.scenesQueue = ["503"]; });
    await typeInto(PROJECT, P1);
    await until((SRETRY) => !!eval(SRETRY), "race A retry", SRETRY);
    await page.evaluate(() => { window.__scene.scenesQueue = ["hold503", "503", "hold503"]; });
    await press("장면 목록 다시 불러오기", PANEL);
    await until((PANEL) => /장면 목록을 다시 불러오고 있어요/.test(eval(PANEL).innerText), "race A reloading", PANEL);
    await typeInto(PROJECT, P3);
    await until((SRETRY) => !!eval(SRETRY) && /잠시 뒤 다시 불러와 주세요/.test(eval(SRETRY).parentElement.innerText), "race B retry", SRETRY);
    assert.equal(await page.evaluate((SRETRY) => eval(SRETRY).getAttribute("aria-busy"), SRETRY), "false", "B 단추는 A의 읽는 중을 물려받지 않음");
    const rg = await sceneGets();
    await press("장면 목록 다시 불러오기", PANEL);
    await until((PANEL) => /장면 목록을 다시 불러오고 있어요/.test(eval(PANEL).innerText), "race B reloading", PANEL);
    await page.evaluate((SRETRY) => { eval(SRETRY).click(); eval(SRETRY).click(); return null; }, SRETRY);
    await settle(250);
    assert.equal(await sceneGets(), rg + 1, "A가 안 끝났어도 B 다시 불러오기 GET 1회, B 읽는 중 중복 누름 0");
    const beforeA = await page.evaluate(() => { document.body.dataset.mark = "1"; return document.activeElement?.textContent.trim() ?? ""; });
    await page.evaluate(() => window.__scene.releaseScenes());
    await settle(400);
    const afterA = await page.evaluate((PANEL) => ({ focus: document.activeElement?.textContent.trim() ?? "", text: /장면 목록을 다시 불러오고 있어요/.test(eval(PANEL).innerText), project: eval(PANEL).querySelector("select").value }), PANEL);
    assert.equal(await page.evaluate((SRETRY) => eval(SRETRY)?.getAttribute("aria-busy"), SRETRY), "true", "늦은 A 응답이 B의 읽는 중을 풀지 않음");
    assert.deepEqual(afterA, { focus: beforeA, text: true, project: P3 }, "늦은 A 응답이 B 초점·안내·선택을 바꾸지 않음");
    assert.equal(await sceneGets(), rg + 1, "늦은 A 응답 뒤에도 B GET 추가 없음");
    await page.evaluate(() => window.__scene.releaseScenes());
    await until((PANEL) => /장면 정보를 지금 불러올 수 없어요/.test(eval(PANEL).innerText), "race B failed", PANEL);
    await settle(200);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), "장면 목록 다시 불러오기", "B 재실패면 B 단추에 초점");
    await press("장면 목록 다시 불러오기", PANEL);
    await until((SCENE) => !!eval(SCENE) && !eval(SCENE).disabled, "race B ok", SCENE);
    await settle(200);
    assert.equal(await page.evaluate((SCENE) => document.activeElement === eval(SCENE), SCENE), true, "B 복구되면 장면 칸 초점");
    // 503 → 다시 불러오기가 401·403·404·422(한도)면 단추가 사라지므로 패널 안 실패 안내에 초점(Design msg_7796092c05c2, Tester msg_35e04812acf6)
    let af;
    for (const [code, message] of [["401", "로그인이 끝났어요. 다시 로그인해 주세요."], ["403", "이 프로젝트의 장면을 볼 권한이 없어요."],
      ["404", "그 프로젝트를 찾지 못했어요."], ["422", "장면이 너무 많아 이 화면에서 고를 수 없어요."]]) {
      await typeInto(PROJECT, P3);
      await until((SCENE) => !!eval(SCENE) && !eval(SCENE).disabled, "P3 before " + code, SCENE);
      await page.evaluate((code) => { window.__scene.scenesQueue = ["503", code]; }, code);
      await typeInto(PROJECT, P1);
      await until((SRETRY) => !!eval(SRETRY), "scene retry " + code, SRETRY);
      const sg = await sceneGets();
      await press("장면 목록 다시 불러오기", PANEL);
      await until(([PANEL, message]) => eval(PANEL).innerText.includes(message), "scene " + code, [PANEL, message]);
      await settle(200);
      af = await page.evaluate((PANEL) => { const a = document.activeElement; return { inPanel: eval(PANEL).contains(a), tag: a?.tagName, role: a?.getAttribute("role"), text: a?.textContent.trim() }; }, PANEL);
      assert.deepEqual(af, { inPanel: true, tag: "P", role: "alert", text: message }, `장면 ${code}이면 실패 안내에 초점`);
      assert.equal(await page.evaluate((SRETRY) => !eval(SRETRY), SRETRY), true, `장면 ${code}이면 다시 불러오기 단추 없음`);
      assert.equal(await sceneGets(), sg + 1, `장면 ${code}: 다시 불러오기 GET 1회`);
    }
    // 503 → 다시 불러오기 200이지만 장면 제작 단계가 닫힌 프로젝트(P2): 장면 칸이 잠기므로 잠금 안내에 초점
    await page.evaluate(() => { window.__scene.scenesQueue = ["503"]; });
    await typeInto(PROJECT, P2);
    await until((SRETRY) => !!eval(SRETRY), "scene retry locked", SRETRY);
    await press("장면 목록 다시 불러오기", PANEL);
    await until((PANEL) => /이 프로젝트는 지금 장면 후보를 올릴 수 없어요/.test(eval(PANEL).innerText), "scene locked", PANEL);
    await settle(200);
    af = await page.evaluate((PANEL) => { const a = document.activeElement; return { inPanel: eval(PANEL).contains(a), tag: a?.tagName, locked: /장면 후보를 올릴 수 없어요/.test(a?.textContent ?? "") }; }, PANEL);
    assert.deepEqual(af, { inPanel: true, tag: "P", locked: true }, "잠긴 프로젝트면 잠금 안내에 초점");
    assert.equal(await page.evaluate((SCENE) => eval(SCENE).disabled, SCENE), true, "잠긴 프로젝트의 장면 칸은 잠김");
    assert.deepEqual(await posts(), [], "장면 다시 불러오기 내내 등록 POST 0");
    await mark(`[...(${PANEL}).querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "장면 후보 등록 닫기")`, "Enter");
    await until((PANEL) => !eval(PANEL), "panel closed 0c", PANEL);

    console.log("STEP 1 단추는 패널만 연다 " + width);
    await press("장면 후보로 등록", TS);
    await until((PANEL) => !!eval(PANEL) && !/불러오는 중/.test(eval(PANEL).querySelector("select").textContent), "panel", PANEL);
    let v = await panel();
    assert.deepEqual(await posts(), [], "여는 것만으로는 보내지 않음");
    assert.deepEqual(v.projects, ["프로젝트를 고르세요", "봄 신상 쇼핑 쇼츠 · 쇼핑 쇼츠", "마감된 주제 쇼츠 · 주제 쇼츠", "가을 주제 쇼츠 · 주제 쇼츠"], "장면 제작 메뉴만");
    assert.deepEqual([v.register, v.consent], [true, [true, false]], "프로젝트·장면 고르기 전 등록·동의 잠금");
    assert.match(v.text, /비공개 자료로 저장하고, 고른 장면의 새 후보 버전으로 올려요\. 공개되지 않고, 장면에서 고른 결과도 바뀌지 않아요\. 요금은 나가지 않아요\./);

    console.log("STEP 2 장면 제작 단계가 닫힌 프로젝트 " + width);
    await typeInto(PROJECT, P2);
    await until((PANEL) => eval(PANEL).querySelectorAll("select").length === 2 && !/불러오는 중/.test(eval(PANEL).querySelectorAll("select")[1].textContent), "locked scenes", PANEL);
    v = await panel();
    assert.equal(v.sceneDisabled, true);
    assert.match(v.alerts.join(" "), /지금 장면 후보를 올릴 수 없어요/);
    assert.deepEqual([v.register, v.consent?.[0]], [true, true]);

    console.log("STEP 3 장면·동의 전 잠금, 등록 본문 " + width);
    await typeInto(PROJECT, P1);
    await until((PANEL) => !eval(PANEL).querySelectorAll("select")[1]?.disabled && /장면 2/.test(eval(PANEL).querySelectorAll("select")[1]?.textContent ?? ""), "open scenes", PANEL);
    v = await panel();
    assert.deepEqual(v.scenes, ["장면을 고르세요", "장면 1 · 지금 고른 결과 버전 1", "장면 2 · 고른 결과 없음"]);
    assert.deepEqual([v.register, v.consent?.[0]], [true, true], "장면 고르기 전");
    await typeInto(SCENE, S2);
    v = await panel();
    assert.deepEqual([v.register, v.consent], [true, [false, false]], "동의 전");
    assert.match(v.text, /봄 신상 쇼핑 쇼츠의 비공개 자료로 저장하고 장면 2의 후보로 올리는 데 동의해요/);
    assert.deepEqual(await posts(), []);
    await check(CONSENT);
    assert.equal((await panel()).register, false);
    await register(1, "created");
    const [first] = await posts();
    assert.match(first.path, /^\/api\/admin\/style-dna\/[^/]+\/tests\/[^/]+\/scene-candidate$/);
    assert.match(first.body.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, "UUIDv7");
    assert.deepEqual({ ...first.body, requestId: "x" }, { requestId: "x", authorized: true, projectId: P1, projectRevision: 4, sceneId: S2 });
    v = await panel();
    assert.match(v.status.join(" "), /장면 2에 후보 버전 1로 등록했어요\. 이미지는 비공개 자료로 저장됐어요\. 장면 선택은 바뀌지 않았어요\./);
    assert.equal(v.link, `/cloud/projects/${P1}/scenes`);
    assert.deepEqual([v.consent?.[1], v.register], [false, true], "등록 뒤 동의를 다시 받는다");
    assert.equal(await tests(), kept, "이전 결과 유지");

    console.log("STEP 4 같은 시험·장면은 기존 버전 " + width);
    await check(CONSENT);
    await register(2, "existing");
    assert.match((await panel()).status.join(" "), /이미 장면 2의 후보 버전 1로 등록돼 있어요\(새로 만들지 않았어요\)/);
    assert.notEqual((await posts())[1].body.requestId, first.body.requestId);

    console.log("STEP 5 응답 모름: 같은 번호로만 다시 확인 " + width);
    await page.evaluate(() => { window.__scene.queue = ["lost"]; });
    await typeInto(SCENE, S1);
    await check(CONSENT);
    await register(3, "lost");
    v = await panel();
    assert.match(v.alerts.join(" "), /결과를 확인하지 못했어요\. 이미 등록됐을 수 있어요\. '결과 다시 확인'은 같은 요청을 다시 보내 확인해요\(새로 만들지 않아요\)\./);
    assert.deepEqual([v.recheck, v.register, v.projects, v.consent], [false, null, null, null], "다른 장면·새 등록 잠금");
    assert.match(v.text, /결과를 모르는 요청: 봄 신상 쇼핑 쇼츠 · 장면 1/);
    await page.screenshot({ path: `${out}/scene-candidate-held-${width}.png` });
    // 패널을 닫았다 열어도 같은 탭 기록으로 보류를 되살린다
    await page.evaluate((PANEL) => eval(PANEL).querySelector("button[aria-label='장면 후보 등록 닫기']").click(), PANEL);
    await until((PANEL) => !eval(PANEL), "closed", PANEL);
    await press("장면 후보로 등록", TS);
    await until((PANEL) => !!eval(PANEL), "reopened", PANEL);
    v = await panel();
    assert.deepEqual([v.recheck, v.register], [false, null], "다시 열어도 보류 유지");
    assert.equal((await posts()).length, 3);
    await press("결과 다시 확인", PANEL);
    await until(() => window.__scene.log.filter((row) => row.method === "POST").length >= 4 && !/확인하고 있어요/.test(document.body.innerText), "recheck", null);
    await settle(200);
    const rows = await posts();
    assert.deepEqual(rows[3].body, rows[2].body, "같은 요청 번호·같은 본문으로만 다시 확인");
    v = await panel();
    assert.match(v.status.join(" "), /앞서 보낸 요청이 이미 처리돼 장면 1의 후보 버전 2로 등록돼 있어요\(새로 만들지 않았어요\)/);
    assert.deepEqual([v.recheck, v.register], [null, true]);
    await until(([PROJECT, SCENE, P1, S1]) => eval(PROJECT)?.value === P1 && eval(SCENE)?.value === S1, "restored choice", [PROJECT, SCENE, P1, S1]);

    console.log("STEP 6 원본 없음·프로젝트 바뀜 " + width);
    await page.evaluate(() => { window.__scene.queue = ["original_missing"]; });
    await typeInto(SCENE, S2);
    await check(CONSENT);
    await register(5, "original_missing");
    v = await panel();
    assert.deepEqual(v.alerts, ["이 결과는 원본 파일이 보존되지 않아 장면 후보로 올릴 수 없어요. '결과 테스트'의 '공정 시작'으로 이미지를 새로 만든 뒤, 새 결과에서 다시 등록해 주세요."]);
    assert.equal(v.recheck, null, "거절은 보류로 남기지 않음");
    // 안내한 동선이 이 화면에 실제로 있다: 결과 테스트의 '공정 시작' 단추는 있고, 이 후보에 없는 '같은 설정으로 다시 생성' 단추는 없다
    assert.deepEqual(await page.evaluate((TS) => { const names = [...eval(TS).querySelectorAll("button")].map((item) => item.textContent.trim());
      return [names.some((name) => name.startsWith("공정 시작")), names.includes("같은 설정으로 다시 생성"), /같은 설정으로 다시 생성/.test(eval(TS).innerText)]; }, TS), [true, false, false]);
    // 거절 뒤 기존 상태: 프로젝트·장면 선택은 그대로, 자동 재전송 없음
    assert.deepEqual(await page.evaluate(([PROJECT, SCENE]) => [eval(PROJECT).value, eval(SCENE).value], [PROJECT, SCENE]), [P1, S2]);
    assert.equal((await posts()).length, 5, "거절 뒤 추가 POST 0");
    const reads = (await log()).filter((row) => row.method === "GET" && row.path.endsWith("/scenes")).length;
    await page.evaluate(() => { window.__scene.queue = ["stale"]; });
    await check(CONSENT);
    await register(6, "stale");
    await until(([n]) => window.__scene.log.filter((row) => row.method === "GET" && row.path.endsWith("/scenes")).length > n, "scenes reload", [reads]);
    assert.match((await panel()).alerts.join(" "), /그사이 프로젝트가 바뀌었어요\. 장면 목록을 다시 불러온 뒤 다시 등록해 주세요\(새 요청으로 보내요\)\./);
    await until((SCENE) => eval(SCENE)?.value === "" && !eval(SCENE).disabled, "scenes reloaded", SCENE);
    v = await panel();
    assert.deepEqual([v.consent, v.register], [[true, false], true], "다시 읽은 뒤 장면·동의를 다시 받는다");

    console.log("STEP 7 409 in_progress(이 탭이 보낸 번호): 같은 번호로만 다시 확인 " + width);
    await page.evaluate(() => { window.__scene.queue = ["in_progress_same"]; });
    await typeInto(SCENE, S2);
    await check(CONSENT);
    await register(7, "in_progress same");
    v = await panel();
    assert.match(v.alerts.join(" "), /보낸 등록이 아직 처리 중이에요\. 이미 등록됐을 수 있어요\. '결과 다시 확인'은 같은 요청을 다시 보내 확인해요\(새로 만들지 않아요\)\./);
    assert.deepEqual([v.recheck, v.register, v.projects], [false, null, null], "새 등록 잠금");
    await press("결과 다시 확인", PANEL);
    await until(() => window.__scene.log.filter((row) => row.method === "POST").length >= 8 && !/확인하고 있어요/.test(document.body.innerText), "same recheck", null);
    await settle(200);
    let rows7 = await posts();
    assert.deepEqual(rows7[7].body, rows7[6].body, "열린 요청이 이 탭의 것이면 같은 번호·같은 본문");
    assert.match((await panel()).status.join(" "), /이미 장면 2의 후보 버전 1로 등록돼 있어요\(새로 만들지 않았어요\)/);

    console.log("STEP 8 409 in_progress(다른 곳의 열린 요청): 그 번호로 보내지 않고 새 등록 잠금 " + width);
    await page.evaluate(() => { window.__scene.queue = ["in_progress_other"]; });
    await typeInto(SCENE, S1);
    await check(CONSENT);
    await register(9, "in_progress other");
    v = await panel();
    assert.match(v.alerts.join(" "), /장면 1에 다른 곳에서 보낸 이 결과의 등록이 아직 처리 중이에요\. 그 요청의 내용을 이 화면에서 확인할 수 없어서 새 등록을 잠가 두었어요\./);
    assert.deepEqual([v.register, v.recheck, v.consent], [true, null, [true, false]], "새 등록·동의 잠금, 같은 번호 재확인 없음");
    await page.screenshot({ path: `${out}/scene-candidate-in-progress-${width}.png` });
    await check(CONSENT).catch(() => {});
    await settle(200);
    assert.equal((await posts()).length, 9, "잠긴 동안 POST 0");
    const reads8 = (await log()).filter((row) => row.method === "GET" && row.path.endsWith("/scenes")).length;
    await press("장면 목록 다시 확인", PANEL);
    await until(([n]) => window.__scene.log.filter((row) => row.method === "GET" && row.path.endsWith("/scenes")).length > n, "release reload", [reads8]);
    await until((SCENE) => !!eval(SCENE) && !eval(SCENE).disabled, "released", SCENE);
    v = await panel();
    assert.deepEqual([v.register, v.alerts], [true, []], "다시 확인 뒤 잠금 풀림, 장면·동의는 다시 받음");
    assert.equal((await posts()).length, 9);

    console.log("STEP 9 asset_not_ready " + width);
    await page.evaluate(() => { window.__scene.queue = ["asset_not_ready"]; });
    await typeInto(SCENE, S1);
    await check(CONSENT);
    await register(10, "asset_not_ready");
    assert.match((await panel()).alerts.join(" "), /이 결과를 장면에 올릴 자료가 아직 준비되지 않았어요/);

    console.log("STEP 10 이미 등록된 장면이라도 낡은 수정 번호의 새 요청은 409, 프로젝트를 못 찾으면 404 " + width);
    await page.evaluate((P1) => { window.__scene.rev[P1] += 1; }, P1);
    await typeInto(SCENE, S2);
    await check(CONSENT);
    await register(11, "stale before existing");
    assert.match((await panel()).alerts.join(" "), /그사이 프로젝트가 바뀌었어요/, "existing으로 답하지 않음");
    await until((SCENE) => eval(SCENE)?.value === "" && !eval(SCENE).disabled, "reloaded after stale", SCENE);
    await page.evaluate(() => { window.__scene.queue = ["notfound"]; });
    await typeInto(SCENE, S2);
    await check(CONSENT);
    await register(12, "not_found");
    v = await panel();
    assert.match(v.alerts.join(" "), /그 프로젝트나 이 시험 기록을 찾지 못했어요\. 목록을 다시 불러와 주세요\./);
    assert.equal(v.recheck, null, "거절은 보류로 남기지 않음");

    console.log("STEP 11 프로젝트 A 장면 응답을 붙잡고 B로 바꾼 뒤 늦은 A 응답이 와도 B 장면·B 대상 POST만 " + width);
    const before11 = (await posts()).length;
    await page.evaluate((P1) => { window.__scene.hold[P1] = true; }, P1);
    await typeInto(PROJECT, P1);
    await until((P1) => typeof window.__scene.release[P1] === "function", "A held", P1);
    v = await panel();
    assert.deepEqual([v.register, v.consent], [true, [true, false]], "A 장면을 받기 전 등록·동의 잠금");
    await typeInto(PROJECT, P3);
    await until((SCENE) => eval(SCENE) && [...eval(SCENE).options].length === 2 && !eval(SCENE).disabled, "B scenes", SCENE);
    await typeInto(SCENE, S3);
    await check(CONSENT);
    await page.evaluate((P1) => { window.__scene.release[P1](); delete window.__scene.release[P1]; }, P1);
    await until(() => window.__scene.log.some((row) => row.method === "LATE"), "A late");
    await settle(400);
    v = await panel();
    assert.deepEqual(v.scenes, ["장면을 고르세요", "장면 1 · 고른 결과 없음"], "늦은 A 응답이 B 장면 목록을 덮지 않음");
    assert.deepEqual(await page.evaluate(([PROJECT, SCENE]) => [eval(PROJECT).value, eval(SCENE).value], [PROJECT, SCENE]), [P3, S3]);
    assert.match(v.text, /가을 주제 쇼츠의 비공개 자료로 저장하고 장면 1의 후보로 올리는 데 동의해요/);
    assert.equal(v.register, false, "B 선택·동의가 그대로라 등록 가능");
    await register(before11 + 1, "B only");
    const b = (await posts()).at(-1).body;
    assert.deepEqual([b.projectId, b.projectRevision, b.sceneId], [P3, 7, S3], "POST 목적지는 B");
    assert.match((await panel()).status.join(" "), /^장면 1에 후보 버전 1로 등록했어요/);
    await page.evaluate((PANEL) => eval(PANEL).scrollIntoView({ block: "start" }), PANEL);
    await settle(250);
    await page.screenshot({ path: `${out}/scene-candidate-${width}.png` });

    const page2 = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      external: performance.getEntriesByType("resource").map((entry) => entry.name).filter((name) => !name.startsWith(location.origin) && !name.startsWith("data:") && !name.startsWith("blob:")) }));
    assert.deepEqual([page2.overflow, page2.external], [0, []]);
    assert.equal(await tests(), kept, "등록 시험 내내 이전 결과 유지");
    results.push({ width, posts: (await posts()).length, outcomes: ["created", "existing", "unknown→replayed", "original_missing", "stale", "in_progress same→existing", "in_progress other→blocked", "asset_not_ready", "stale before existing", "not_found", "late A ignored→B only"] });
  }
} finally {
  await task.finish({ keep: [] }).catch(() => {});
}
console.log("SCENE-CANDIDATE-UI " + JSON.stringify(results));
