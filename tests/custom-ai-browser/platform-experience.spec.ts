import {once} from "node:events";
import {expect,test} from "@playwright/test";
// @ts-expect-error Isolated browser fixture host.
import {createPlatformServer} from "./platform-server.mjs";
let fixture:Awaited<ReturnType<typeof createPlatformServer>>,origin:string;
test.beforeEach(async()=>{fixture=await createPlatformServer();fixture.server.listen(0,"127.0.0.1");await once(fixture.server,"listening");origin=`http://127.0.0.1:${fixture.server.address().port}`;});
test.afterEach(async()=>{await fixture.close();});

test("pauses denied progress reads and resumes the same saved run after throttling", async ({ page, request }) => {
  await request.post(origin + "/fixture/pause", { data: { paused: true } });
  await page.clock.install();
  const reads: string[] = [];
  let starts = 0;
  let denied = true;
  page.on("request", req => {
    if (req.method() === "POST" && new URL(req.url()).pathname.endsWith("/platform/runs")) starts++;
  });
  await page.route(url => url.pathname.endsWith("/platform/runs") && url.searchParams.has("afterCursor"), route => {
    reads.push(route.request().url());
    if (denied) return route.fulfill({ status: 402, json: { error: "Project progress is unavailable." } });
    if (reads.length === 2) return route.fulfill({ status: 429, headers: { "Retry-After": "12" }, json: { error: "Please wait." } });
    return route.continue();
  });
  await page.goto(origin);
  await page.getByRole("textbox", { name: "Describe your idea", exact: true }).fill("Save my project.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Project progress is unavailable.")).toBeVisible();
  const composer = page.getByRole("textbox", { name: "Message your project", exact: true });
  await composer.fill("Keep this follow-up.");
  await page.clock.runFor(6_000);
  expect(reads).toHaveLength(1);

  denied = false;
  await page.getByRole("button", { name: "Retry progress", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting to saved progress…" })).toBeVisible();
  await page.clock.runFor(8_000);
  expect(reads).toHaveLength(2);
  const resumed = page.waitForResponse(res => res.url() === reads[0] && res.status() === 200);
  await page.clock.runFor(4_100);
  await resumed;
  expect(new Set(reads)).toEqual(new Set([reads[0]]));
  await expect(page.getByRole("button", { name: "Retry progress", exact: true })).toHaveCount(0);
  await expect(page.getByText("Project progress is unavailable.")).toHaveCount(0);
  await expect(composer).toHaveValue("Keep this follow-up.");
  expect(starts).toBe(1);
});

test("pauses progress after three consecutive service failures", async ({ page, request }) => {
  await request.post(origin + "/fixture/pause", { data: { paused: true } });
  await page.clock.install();
  let reads = 0;
  const progressPath = (url: URL) => url.pathname.endsWith("/platform/runs") && url.searchParams.has("afterCursor");
  await page.route(progressPath, route => {
    reads++;
    return route.fulfill({ status: 503, json: { error: "Progress service is busy." } });
  });
  await page.goto(origin);
  await page.getByRole("textbox", { name: "Describe your idea", exact: true }).fill("Check my saved work.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting to saved progress…" })).toBeVisible();
  const second = page.waitForResponse(res => progressPath(new URL(res.url())) && res.status() === 503);
  await page.clock.runFor(5_100);
  await (await second).finished();
  await page.clock.runFor(10_200);
  await expect(page.getByRole("button", { name: "Retry progress", exact: true })).toBeVisible();
  await page.clock.fastForward(120_000);
  expect(reads).toBe(3);
});

test("reloads saved projects and restores an unsent draft after the initial list failed", async ({ page }) => {
  const draft = "Keep the reading list in my project.";
  const composer = page.getByRole("textbox", { name: "Describe your idea", exact: true });
  await page.clock.install();
  await page.goto(origin);
  await composer.fill(draft);
  await page.getByRole("combobox", { name: "Work mode" }).selectOption("plan");
  await page.clock.runFor(300);

  let reads = 0;
  await page.route(url => url.pathname === "/api/custom-ai/platform/projects" && url.searchParams.has("limit"), route => {
    if (++reads === 1) return route.fulfill({ status: 503, json: { error: "Saved projects are temporarily unavailable." } });
    return route.continue();
  });
  await page.reload();
  await expect(composer).toBeDisabled();
  await page.getByRole("button", { name: "Reload saved projects" }).click();
  await expect(composer).toBeEnabled();
  await expect(composer).toHaveValue(draft);
  await expect(page.getByRole("combobox", { name: "Work mode" })).toHaveValue("plan");
  expect(reads).toBe(2);
});

test("keeps the most recent project edit on an immediate tab reload", async ({ page }) => {
  await page.clock.install();
  await page.goto(origin);
  const composer = page.getByRole("textbox", { name: "Describe your idea", exact: true });
  await composer.fill("Keep my reading list.");
  await page.clock.runFor(300);

  const latest = "Keep my reading list. Add the new title.";
  await composer.fill(latest);
  await page.getByRole("combobox", { name: "Work mode" }).selectOption("plan");
  await page.reload();
  await expect(composer).toHaveValue(latest);
  await expect(page.getByRole("combobox", { name: "Work mode" })).toHaveValue("plan");
  await page.getByRole("combobox", { name: "Fixture account" }).selectOption("bob");
  await expect(composer).toBeEnabled();
  await expect(composer).toHaveValue("");
});

test("opens the saved result after one temporary revision read error",async({page})=>{
 const creations:string[]=[],titles:string[]=[];
 let finished=false,finalReads=0,runStarts=0;
 await page.route(url=>url.pathname.endsWith("/platform/runs")&&url.searchParams.has("runId"),async route=>{
   const response=await route.fetch(),progress=await response.json();
   if(progress.run&&!['queued','running'].includes(progress.run.status))finished=true;
   await route.fulfill({response,json:progress});
 });
 await page.route(url=>url.pathname.endsWith("/platform/projects")&&url.searchParams.has("projectId"),route=>{
   if(finished&&route.request().method()==="GET"&&++finalReads===1){
     return route.fulfill({status:503,json:{error:"Saved files are temporarily unavailable."}});
   }
   return route.continue();
 });
 page.on("request",request=>{
   if(request.method()==="POST"&&request.url().endsWith("/platform/runs"))runStarts++;
 });
 page.on("request",request=>{if(request.method()==="POST"&&request.url().endsWith("/platform/projects"))creations.push(request.postDataJSON().projectId);if(request.method()==="PATCH"&&request.url().endsWith("/platform/projects"))titles.push(request.postDataJSON().patch.title);});
 await page.goto(origin);const input=page.getByRole("textbox",{name:"Describe your idea",exact:true});await expect(input).toBeEnabled();
 await input.fill("Build a shared counter for our game");await input.press("Enter");
 await expect(page.getByText("The counter source is saved. Behavior checks have not run yet.",{exact:true})).toBeVisible({timeout:12000});
 await expect(page.getByRole("tab",{name:"Files",exact:true})).toHaveAttribute("aria-selected","true");
 expect(creations).toHaveLength(1);expect(titles).toEqual(["Shared counter for our game"]);
 expect(finalReads).toBe(2);expect(runStarts).toBe(1);
 await expect(page.getByRole("button",{name:"index.js",exact:true})).toBeVisible();
 await page.getByRole("button",{name:"Your work",exact:true}).click();
 await expect(page.getByRole("button",{name:/Shared counter.*Project/})).toBeVisible();
});

test("uses the selected network for a hook starter and resets a new project to build mode",async({page})=>{
 await page.goto(origin);
 await page.getByRole("combobox",{name:"Network for contract starters",exact:true}).selectOption("99901");
 await page.getByRole("button",{name:/^Custom hook/}).click();
 const input=page.getByRole("textbox",{name:"Describe your idea",exact:true});
 await expect(input).toHaveValue("Build a custom hook on Elysium. ");
 await page.getByRole("combobox",{name:"Network for contract starters",exact:true}).selectOption("8453");
 const hook=page.getByRole("button",{name:/^Custom hook/});
 await expect(input).toHaveValue("Build a custom hook on Base. ");
 await input.fill("Build a custom hook on Base. Keep the original fee policy.");
 await expect(page.getByRole("combobox",{name:"Network for contract starters",exact:true})).toBeDisabled();
 await expect(hook).toBeDisabled();await expect(page.getByRole("button",{name:/^Web app/})).toBeDisabled();
 await input.fill("");await expect(hook).toBeEnabled();
 await page.getByRole("combobox",{name:"Work mode",exact:true}).selectOption("plan");
 await page.getByRole("button",{name:"New project",exact:true}).click();
 await expect(page.getByRole("textbox",{name:"Message your project",exact:true})).toBeEnabled();
 await expect(page.getByRole("combobox",{name:"Work mode",exact:true})).toHaveValue("build");
 await expect(page.getByRole("textbox",{name:"Message your project",exact:true})).toHaveValue("");
});

test("restores the starter network and submits the selected network and work mode", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin);
  const network = page.getByRole("combobox", { name: "Network for contract starters" });
  const mode = page.getByRole("combobox", { name: "Work mode" });
  const composer = page.getByRole("textbox", { name: "Describe your idea" });
  const runs: { prompt: string; operation: string }[] = [];
  page.on("request", req => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/api/custom-ai/platform/runs") runs.push(req.postDataJSON());
  });
  await network.selectOption("99901");
  await page.getByRole("button", { name: /^Contract \+ app/ }).click();
  await mode.selectOption("plan");
  await page.reload();
  await expect(composer).toHaveValue("Build a connected project on Elysium with a custom contract and a web app. ");
  await expect(network).toHaveValue("99901");
  await network.selectOption("999");
  const prompt = "Build a connected project on HyperEVM with a custom contract and a web app.";
  await expect(composer).toHaveValue(prompt + " ");
  await expect(mode).toHaveValue("plan");
  expect(runs).toHaveLength(0);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(() => runs.map(({ prompt, operation }) => ({ prompt, operation }))).toEqual([{ prompt, operation: "plan" }]);
});

for(const summary of ["provider-refused","incomplete"])test(`keeps editing available and distinguishes ${summary} from an unchanged continuation`,async({page,request})=>{
 await request.post(origin+"/fixture/fail-next",{headers:{Authorization:"Bearer fixture-alice"},data:{code:summary}});
 let starts=0;page.on("request",r=>{if(r.method()==="POST"&&r.url().endsWith("/platform/runs"))starts++;});
 await page.goto(origin);await page.getByRole("textbox",{name:"Describe your idea",exact:true}).fill("Read the saved project");await page.getByRole("button",{name:"Send",exact:true}).click();
 const input=page.getByRole("textbox",{name:"Message your project",exact:true}),continuation=page.getByRole("button",{name:"Continue from here",exact:true});
 if(summary==="provider-refused"){
  await expect(page.getByRole("region",{name:"Project chat"}).getByText(/AI provider declined/)).toBeVisible();
  await expect(continuation).toHaveCount(0);
 }else await expect(continuation).toBeVisible();
 const draft="Explain the saved requirements instead";
 await expect(input).toBeEnabled();await input.fill(draft);
 if(summary==="incomplete"){
  const mode=page.getByRole("combobox",{name:"Work mode"});
  await mode.selectOption("plan");await continuation.click();
  await expect(input).toHaveValue(draft);await expect(mode).toHaveValue("plan");await expect(input).toBeFocused();
  await expect(page.getByText("Send or clear your draft before using this suggestion.",{exact:true})).toBeVisible();
  await input.clear();await continuation.click();
  await expect(input).toHaveValue(/^Continue from the saved project\./);await expect(mode).toHaveValue("build");
 }
 expect(starts).toBe(1);
});

for (const followup of [undefined, "Also add a version label later."]) {
  const name = followup ? "keeps the next draft through a first-project retry and reload"
    : "recovers a lost first-project response with the same project after reload";
  test(name, async ({ page, request }) => {
    await request.post(origin + "/fixture/pause", { data: { paused: true } });
    const original = "Keep this first project exactly once";
    const ids: string[] = [], submitted: string[] = [];
    page.on("request", req => {
      if (req.method() === "POST" && req.url().endsWith("/platform/runs")) submitted.push(req.postDataJSON().prompt);
    });
    await page.route("**/api/custom-ai/platform/projects", async route => {
      if (route.request().method() !== "POST") return route.continue();
      ids.push(route.request().postDataJSON().projectId);
      if (ids.length === 1) {
        await route.fetch();
        return route.abort("failed");
      }
      return route.continue();
    });
    const first = page.getByRole("textbox", { name: "Describe your idea", exact: true });
    const composer = page.getByRole("textbox", { name: "Message your project", exact: true });
    const retry = page.getByRole("button", { name: "Retry saved message", exact: true });
    const send = page.getByRole("button", { name: "Send", exact: true });
    const stop = page.getByRole("button", { name: "Stop", exact: true });
    await page.goto(origin);
    await first.fill(original);
    await send.click();
    await expect(retry).toBeVisible();
    if (followup) await first.fill(followup);
    await page.reload();
    await expect(composer).toHaveValue(followup ?? original);
    await (followup ? retry : send).click();
    await expect(stop).toBeVisible();
    await expect(composer).toHaveValue(followup ?? "");
    await page.reload();
    await expect(composer).toHaveValue(followup ?? "");
    expect(submitted).toEqual([original]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(1);
    const listed = await request.get(origin + "/api/custom-ai/platform/projects", { headers: { Authorization: "Bearer fixture-alice" } });
    expect((await listed.json()).projects).toHaveLength(1);
    await stop.click();
    await expect(stop).toBeHidden();
  });
}

test("shows real work phases and keeps input credentials out of a new project",async({page,request})=>{
 await page.goto(origin);let created=0;page.on("request",r=>{if(r.method()==="POST"&&r.url().endsWith("/platform/projects"))created++;});
 const box=page.getByRole("textbox",{name:"Describe your idea",exact:true});await box.fill("Use sk-ant-api03-"+"a".repeat(120));await page.getByRole("button",{name:"Send",exact:true}).click();
 await expect(page.getByRole("alert")).toContainText("private credential");expect(created).toBe(0);
 await request.post(origin+"/fixture/pause",{data:{paused:true}});
 await page.route(url=>url.pathname.endsWith("/platform/runs")&&url.searchParams.has("runId"),async route=>{if(route.request().method()!=="GET")return route.continue();const r=await route.fetch(),body=await r.json();await route.fulfill({json:{...body,run:{...body.run,status:body.run.status==="stopped"?"stopped":"running"},activeStep:{capabilityId:"project.check",state:"dispatching"},events:[{cursor:"1",capabilityId:"project.patch",ok:true},{cursor:"2",capabilityId:"repository.import",ok:false}]}});});
 await box.fill("Check the saved game files");await page.getByRole("button",{name:"Send",exact:true}).click();
 await expect(page.getByRole("status").filter({hasText:"Checking your app"})).toBeVisible();await expect(page.getByText("Files saved",{exact:true})).toBeVisible();await expect(page.getByText("Files imported",{exact:true})).toBeHidden();
 await expect(page.getByText(/work units ·/)).toBeHidden();await page.getByText("Run details",{exact:true}).click();await expect(page.getByText(/work units ·/)).toBeVisible();
 await page.getByRole("button",{name:"Stop",exact:true}).click();await expect(page.getByRole("button",{name:"Stop",exact:true})).toBeHidden();
});

test("queues only a checked current app preview and opens it without publishing",async({page})=>{
 let projectId="",revisionId="",release:Record<string,unknown>|undefined;const writes:Record<string,unknown>[]=[];
  await page.route(url=>url.pathname.endsWith("/platform/projects")&&url.searchParams.has("projectId"),async route=>{const r=await route.fetch(),body=await r.json();projectId=body.project.projectId;revisionId=body.project.revisionId;body.project.document.architecture={application:{framework:"static",outputDirectory:"public"}};await route.fulfill({json:body});});
 await page.route("**/api/custom-ai/platform/checks**",route=>route.fulfill({json:{level:"checked",verified:true,missingRequirementIds:[],evidence:[]}}));
 await page.route("**/api/custom-ai/platform/releases**",async route=>{
  if(route.request().method()==="POST"){const body=route.request().postDataJSON();writes.push(body);expect(body.mode).toBe("preview");expect(body.action).toBe("queue");release={id:"11111111-1111-4111-8111-111111111111",revisionId,state:"ready",mode:"preview",url:"https://checked-preview.vercel.app",errorCode:null,observedAt:new Date().toISOString()};return route.fulfill({status:202,json:{release}});}
  return route.fulfill({json:{releases:release?[release]:[]}});
 });
 await page.route("https://checked-preview.vercel.app/**",route=>route.fulfill({contentType:"text/html",body:"<h1>Saved app preview</h1>"}));
 await page.goto(origin);await page.getByRole("textbox",{name:"Describe your idea",exact:true}).fill("Build a game with saved scores");await page.getByRole("button",{name:"Send",exact:true}).click();
 await expect(page.getByTitle("Your app preview")).toBeVisible({timeout:12000});expect(projectId).not.toBe("");expect(writes).toHaveLength(1);expect(writes[0].idempotencyKey).toMatch(/^preview:/);
 await expect(page.getByRole("button",{name:"Publish this version",exact:true})).toBeVisible();
 await page.reload();await page.getByRole("tab",{name:"Preview & run",exact:true}).click();await expect(page.getByTitle("Your app preview")).toBeVisible();expect(writes).toHaveLength(1);
});

for(const reason of ["unchecked version","preview opted out"])test(`does not queue an app preview for ${reason}`,async({page})=>{
 let writes=0;
 await page.route(url=>url.pathname.endsWith("/platform/projects")&&url.searchParams.has("projectId"),async route=>{const r=await route.fetch(),body=await r.json();body.project.document.architecture={kind:"application",application:{framework:"static",outputDirectory:"public"}};await route.fulfill({json:body});});
 await page.route("**/api/custom-ai/platform/checks**",route=>route.fulfill({json:{level:"checked",verified:reason!=="unchecked version",missingRequirementIds:[],evidence:[]}}));
 await page.route("**/api/custom-ai/platform/releases**",route=>{if(route.request().method()==="POST")writes++;return route.fulfill({json:{releases:[]}});});
 await page.goto(origin);
 if(reason==="preview opted out")await page.getByRole("checkbox",{name:"Preview apps after successful checks",exact:true}).uncheck();
 await page.getByRole("textbox",{name:"Describe your idea",exact:true}).fill("Build an app with a score counter");await page.getByRole("button",{name:"Send",exact:true}).click();
 const preview=page.getByRole("button",{name:/^Build preview for version/});await expect(preview).toBeVisible({timeout:12000});
 if(reason==="unchecked version")await expect(preview).toBeDisabled();else await expect(preview).toBeEnabled();
 expect(writes).toBe(0);await expect(page.getByTitle("Your app preview")).toHaveCount(0);
});
