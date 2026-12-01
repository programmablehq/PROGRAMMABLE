import {once} from "node:events";
import type {Server} from "node:http";
import {expect,test,type Page} from "@playwright/test";
// @ts-expect-error The isolated esbuild fixture is a JavaScript host.
import {createHistoryServer} from "./history-server.mjs";
import {LEGACY_CONVERSATION,type ConversationItem} from "../../lib/custom-ai/conversation";
import type {ChatRequest,ChatResult} from "../../lib/custom-ai/types";
import type {StudioState} from "../../lib/custom-ai/studio";
import {EMPTY_COIN_SETUP} from "../../lib/custom-ai/coin-setup";
import {studioSnapshot} from "../../lib/custom-ai/studio-sync";
import type { GeneralProjectView } from "../../lib/custom-ai/project-view";
import type { LaunchIntent } from "../../lib/custom-ai/launch-intent";
import { overviewFromView } from "../../lib/custom-ai/project-overview";
import { createProductBlueprint } from "../../lib/custom-ai/product/blueprint";
import { canonicalBrowserSha256V2 } from "../../lib/custom-launch/browser-authority-v2";
import type { ProductImplementation } from "../../lib/custom-ai/product/implementation";
let server:Server,origin:string;
test.beforeAll(async()=>{server=await createHistoryServer();server.listen(0,"127.0.0.1");await once(server,"listening");const address=server.address();if(!address||typeof address==="string")throw Error("Missing fixture port");origin=`http://127.0.0.1:${address.port}`;});
test.afterAll(async()=>{if(server)await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));});

test("pilot denial keeps an existing coin chat and its unsent message available",async({page})=>{
 const f=await fixture(page),account="0x"+"a".repeat(40),now=new Date().toISOString(),key="alice:"+account+":"+LEGACY_CONVERSATION;
 f.chats.set(key,{id:LEGACY_CONVERSATION,account,title:"Existing coin",archived:false,revision:1,createdAt:now,updatedAt:now});
 f.studios.set(key,{revision:1,state:{settings:EMPTY_COIN_SETUP,messages:[{role:"user",content:"Earlier private rules"}],input:"Keep my unsent edit"}});
 let projectWrites=0;
 await page.route("**/api/custom-ai/platform/**",route=>{if(route.request().method()!=="GET")projectWrites++;return route.fulfill({status:403,json:{code:"platform-pilot",error:"The project workspace is not available for this account yet."}});});
 await page.goto(origin+"?platform=1");const box=page.getByRole("textbox",{name:"Describe your coin or ask a question",exact:true});
 await expect(box).toHaveValue("Keep my unsent edit");await expect(page.getByText("Earlier private rules",{exact:true})).toBeVisible();
 await expect(page.getByRole("button",{name:"Back to projects",exact:true})).toHaveCount(0);expect(projectWrites).toBe(0);expect(f.calls).toEqual([]);
 await page.reload();await expect(box).toHaveValue("Keep my unsent edit");expect(f.calls).toEqual([]);
});

test("one work history opens projects and saves a legacy draft before switching",async({page})=>{
 const f=await fixture(page),account="0x"+"a".repeat(40),now=new Date().toISOString(),key="alice:"+account+":"+LEGACY_CONVERSATION;
 f.chats.set(key,{id:LEGACY_CONVERSATION,account,title:"Earlier coin",archived:false,revision:1,createdAt:now,updatedAt:now});
 f.studios.set(key,{revision:1,state:{settings:EMPTY_COIN_SETUP,messages:[{role:"user",content:"Keep the original coin rules"}],input:"An unsent coin edit"}});
 const projectId="11111111-1111-4111-8111-111111111111",revisionId="sha256:"+"f".repeat(64);
 const project={projectId,ownerId:"alice",revisionId,parentRevisionId:null,ordinal:1,createdAt:now,document:{title:"Game counter",files:{},requirements:[],dependencies:{},architecture:null}};
 let writes=0;
 let historyReads=0;
 page.on("request",request=>{
   const url=new URL(request.url());
   if(request.method()==="GET"&&url.pathname==="/api/custom-ai/conversations"&&!url.searchParams.has("id"))historyReads++;
 });
 await page.route("**/api/custom-ai/platform/**",route=>{
  const req=route.request(),url=new URL(req.url());if(req.method()!=="GET")writes++;
  if(url.pathname.endsWith("/projects"))return route.fulfill({json:url.searchParams.has("projectId")?{project}:{projects:req.headers().authorization?.endsWith(":bob")?[]:[{projectId,revisionId,title:"Game counter",updatedAt:now}]}});
  if(url.pathname.endsWith("/runs"))return route.fulfill({json:{runs:[]}});
  return route.fulfill({json:{}});
 });
 await page.clock.install();
 await page.goto(origin+"?platform=1");
 await expect(page.getByRole("textbox",{name:"Message your project",exact:true})).toBeVisible();
 await page.clock.runFor(350);
 expect(historyReads).toBe(0);
 await page.getByRole("button",{name:"Your work",exact:true}).click();
 const work=page.getByRole("navigation",{name:"Work history",exact:true});
 await expect(work.getByRole("button",{name:/Game counter.*Project/})).toBeVisible();
 await expect(work.getByRole("button",{name:/Earlier coin.*Coin chat/})).toBeVisible();
 expect(historyReads).toBe(1);
 await work.getByRole("button",{name:/Earlier coin.*Coin chat/}).click();
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question",exact:true});await expect(box).toHaveValue("An unsent coin edit");
 await box.fill("Keep this newer unsent edit");await page.getByRole("button",{name:"Your work",exact:true}).click();await work.getByRole("button",{name:/Game counter.*Project/}).click();
 await expect(page.getByRole("textbox",{name:"Message your project",exact:true})).toBeVisible();
 await expect(page.getByRole("tabpanel",{name:"Project",exact:true}).getByRole("heading",{name:"Game counter",exact:true})).toBeVisible();
 await expect.poll(()=>f.studios.get(key)?.state.input).toBe("Keep this newer unsent edit");
 await page.getByRole("button",{name:"Your work",exact:true}).click();await work.getByRole("button",{name:/Earlier coin.*Coin chat/}).click();await expect(box).toHaveValue("Keep this newer unsent edit");
 await page.getByRole("button",{name:"Switch sample identity",exact:true}).click();
 await expect(page.getByRole("textbox",{name:"Describe your idea",exact:true})).toBeVisible();
 await page.getByRole("button",{name:"Your work",exact:true}).click();
 await expect(work.getByText("Game counter",{exact:true})).toHaveCount(0);await expect(work.getByText("Earlier coin",{exact:true})).toHaveCount(0);
 expect(writes).toBe(0);expect(f.calls).toEqual([]);
});

test("pilot admission is reconsidered for a different principal using the same wallet",async({page})=>{
 const f=await fixture(page);
 await page.route("**/api/custom-ai/platform/**",route=>route.request().headers().authorization?.endsWith(":bob")
  ?route.fulfill({json:{projects:[]}})
  :route.fulfill({status:403,json:{code:"platform-pilot",error:"The project workspace is not available for this account yet."}}));
 await page.goto(origin+"?platform=1");await expect(page.getByRole("textbox",{name:"Describe your coin or ask a question",exact:true})).toBeVisible();
 await page.getByRole("button",{name:"Switch sample identity",exact:true}).click();
  await expect(page.getByRole("textbox",{name:"Describe your idea",exact:true})).toBeVisible();
 await expect(page.getByRole("textbox",{name:"Describe your coin or ask a question",exact:true})).toHaveCount(0);
 await page.getByRole("button",{name:"Switch sample identity",exact:true}).click();
 await expect(page.getByRole("textbox",{name:"Describe your coin or ask a question",exact:true})).toBeVisible();expect(f.calls).toEqual([]);
});

test("a page reload refreshes pilot admission while preserving the existing coin draft",async({page})=>{
 const f=await fixture(page),account="0x"+"a".repeat(40),now=new Date().toISOString(),key="alice:"+account+":"+LEGACY_CONVERSATION;
 f.chats.set(key,{id:LEGACY_CONVERSATION,account,title:"Existing coin",archived:false,revision:1,createdAt:now,updatedAt:now});
 f.studios.set(key,{revision:1,state:{settings:EMPTY_COIN_SETUP,messages:[{role:"user",content:"Earlier private rules"}],input:"Keep this draft after admission changes"}});
 let admitted=false;
 await page.route("**/api/custom-ai/platform/**",route=>admitted?route.fulfill({json:{projects:[]}}):route.fulfill({status:403,json:{code:"platform-pilot",error:"The project workspace is not available for this account yet."}}));
 await page.goto(origin+"?platform=1");
 const draft=page.getByRole("textbox",{name:"Describe your coin or ask a question",exact:true});
 await expect(draft).toHaveValue("Keep this draft after admission changes");
 admitted=true;await page.reload();
  await expect(page.getByRole("textbox",{name:"Describe your idea",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Your work",exact:true}).click();
  await page.getByRole("button",{name:/Existing coin.*Coin chat/}).click();
 await expect(draft).toHaveValue("Keep this draft after admission changes");expect(f.calls).toEqual([]);
});

test("pilot denial preserves the explicitly submitted guest idea without starting a model run",async({page})=>{
 const f=await fixture(page);
 await page.route("**/api/custom-ai/platform/**",route=>route.fulfill({status:403,json:{code:"platform-pilot",error:"The project workspace is not available for this account yet."}}));
 await page.goto(origin+"?platform=1&signed-out=1");const idea="A hook that supports our next game";
 await page.getByRole("textbox",{name:"Describe your project or ask a question",exact:true}).fill(idea);
 await page.getByRole("textbox",{name:"Describe your project or ask a question",exact:true}).press("Enter");
 await page.getByRole("button",{name:"Finish sample connection",exact:true}).click();
 await expect(page.getByRole("textbox",{name:"Describe your coin or ask a question",exact:true})).toHaveValue(idea);expect(f.calls).toEqual([]);
});

function generalFixture(revision=1,compiled=true){
 const intent:LaunchIntent={version:1,id:"general-browser-design",revision:(revision===1?"c":"d").repeat(64),...(revision>1?{parentRevision:"c".repeat(64)}:{}),
  requirements:[{id:"counter",text:revision===1?"Anyone can increment the counter":"Anyone can increment and read the counter",kind:"behavior",open:null,origin:{kind:"legacy"}}],unresolved:[],changes:[]};
 const generalProject:GeneralProjectView={version:1,projectHash:`sha256:${(revision===1?"a":"b").repeat(64)}`,artifactHash:`sha256:${"f".repeat(64)}`,chainId:1,intentRevision:intent.revision,summary:"A general counter contract",
  compiler:{version:"0.8.26+commit.8a97fa7a",optimizerRuns:1000,viaIR:false,evmVersion:"cancun"},entrypoints:[{source:"Counter.sol",contract:"Counter",role:"auxiliary"}],sourceFiles:1,sourceBytes:240,compiled,
  diagnostics:compiled?[]:[{severity:"error",message:"The source needs a declared helper."}],requirementCoverage:"proposed",verification:"not-run",launchReady:false};
 return {intent,generalProject,reply:"The complete general source is saved.",change:compiled?"applied" as const:"blocked" as const};
}
function checkedFixture(revision=1,passed=true){
 const base=generalFixture(revision);
 return {...base,change:passed?"applied" as const:"blocked" as const,generalProject:{...base.generalProject,blueprintId:`sha256:${"2".repeat(64)}` as const,
  scenarios:{scope:"isolated-declared-scenarios-v1" as const,hash:`sha256:${"3".repeat(64)}` as const,planHash:`sha256:${"4".repeat(64)}` as const,passed,cases:5,
    failures:passed?[]:[{caseId:"increment-one",code:"return-value",message:"The declared increment did not match."}]}}};
}

test("source-linked product actions remain inspectable after reload",async({page},info)=>{
 const f=await fixture(page),result=checkedFixture();
 const product=createProductBlueprint({components:[{id:"counter",kind:"adapter",name:"Counter",purpose:"Track the counter",requirementIds:["counter"],dependsOn:[]}],assets:[],flows:[],services:[],
   interfaceActions:[{id:"read-counter",target:"counter",kind:"inspect",requirementIds:["counter"]}]},result.intent,1);
 const body:Omit<ProductImplementation,"id">={version:1,productBlueprintId:product.id,projectHash:result.generalProject.projectHash,artifactHash:result.generalProject.artifactHash,
   checkBlueprintId:result.generalProject.blueprintId,intentRevision:result.intent.revision,evidence:"declared-scenarios-passed",deployed:false,
   components:[{id:"counter",fixture:"counter",source:"Counter.sol",contract:"Counter"}],actions:[{id:"read-counter",target:"counter",fixture:"counter",signature:"value()",mutability:"view"}]};
 const implementation={...body,id:canonicalBrowserSha256V2("programmable.product-implementation.v1",body)};
 f.control.respond=()=>({...result,productBlueprint:product,generalProject:{...result.generalProject,productBlueprintId:product.id,implementation}});
 await page.goto(origin);
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await box.fill("Build the counter");await box.press("Enter");
 const summary=page.locator("summary").filter({hasText:/^How it works/});await summary.click();
 const actions=page.getByRole("region",{name:"Linked contract actions"});
 await expect(actions).toBeVisible();await expect(actions.getByText("value()",{exact:true})).toBeVisible();
 await page.setViewportSize({width:360,height:900});
 const toggle=page.getByRole("button",{name:"Coin preview and details",exact:true});
 if(await toggle.getAttribute("aria-expanded")==="false")await toggle.click();
 await actions.scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:info.outputPath("product-functions-360.png"),fullPage:true});
 await page.setViewportSize({width:1440,height:900});await page.reload();await summary.click();
 await expect(actions.getByText("value()",{exact:true})).toBeVisible();
 expect(f.calls).toHaveLength(1);
});

test("observed simulation is readable by keyboard and survives reload without extra requests",async({page},info)=>{
 const f=await fixture(page),result=checkedFixture();
 const execution={version:1 as const,environment:"isolated-declared-fixtures" as const,networkAccess:false as const,gasFeesCharged:false as const,
   plannedSteps:2,executedSteps:2,detailsComplete:true,steps:[
     {id:"send-payment",contract:"main",signature:"pay()",from:"trader-a" as const,afterSeconds:0,value:"1000",read:false,status:"success" as const,
       outputs:[],events:[],nativeChanges:[{account:"account/creator",before:"1000000000000000000000000",after:"1000000000000000000001000"}],detailsComplete:true},
     {id:"read-count",contract:"main",signature:"value()",from:"trader-a" as const,afterSeconds:0,value:"0",read:true,status:"success" as const,
       outputs:[{name:"value",type:"uint256",value:"1",truncated:false}],events:[],nativeChanges:[],detailsComplete:true},
   ]};
 f.control.respond=()=>({...result,generalProject:{...result.generalProject,scenarios:{...result.generalProject.scenarios,execution}}});
 await page.goto(origin);
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});
 await box.fill("Build my payment hook");await box.press("Enter");
 const summary=page.locator("summary").filter({hasText:/^Simulation/});
 await summary.focus();await page.keyboard.press("Enter");
 const observed=page.getByRole("region",{name:"Observed contract simulation"});
 await expect(observed).toBeVisible();await expect(observed.getByText("+1000 wei",{exact:true})).toBeVisible();
 await expect(observed.getByText("Local simulation with test balances.",{exact:false})).toBeVisible();
 for(const width of [360,1440]){
   await page.setViewportSize({width,height:900});
   const toggle=page.getByRole("button",{name:"Coin preview and details",exact:true});
   if(width===360&&await toggle.getAttribute("aria-expanded")==="false")await toggle.click();
   await expect(observed).toBeVisible();await expect(observed.getByText("+1000 wei",{exact:true})).toBeVisible();
   await observed.scrollIntoViewIfNeeded();
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await page.screenshot({path:info.outputPath(`simulation-${width}.png`),fullPage:true});
 }
 await page.reload();await expect(summary).toBeVisible();await summary.click();
 await expect(observed.getByText("+1000 wei",{exact:true})).toBeVisible();
 expect(f.calls).toHaveLength(1);
});

for(const width of [360,1440])test(`platform first visit supports app and API ideas before wallet connection at ${width}px`,async({page})=>{
 const f=await fixture(page);await page.setViewportSize({width,height:900});await page.goto(origin+'/?signed-out=1&platform=1');
 await expect(page.getByRole('heading',{name:'What would you like to build?',exact:true})).toBeVisible();
 const region=page.getByRole('region',{name:'Build your project',exact:true});await expect(region).toHaveAttribute('data-chat-state','wallet-required');
 await expect(region.getByText('New project',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'An app with saved data',exact:true}).click();
 const input=page.getByRole('textbox',{name:'Describe your project or ask a question',exact:true});
 await expect(input).toHaveValue('Build a shared scoreboard with a frontend, backend and persistent scores.');
 await page.reload();await expect(input).toHaveValue('Build a shared scoreboard with a frontend, backend and persistent scores.');
 const otherStarter=page.getByRole('button',{name:'Connect an external API',exact:true});
 await otherStarter.click();
 const edited=(await input.inputValue())+' Keep yesterday’s scores.';
 await input.fill(edited);await expect(otherStarter).toBeDisabled();
 await page.reload();await expect(input).toHaveValue(edited);await expect(otherStarter).toBeDisabled();
 await input.fill('');await expect(otherStarter).toBeEnabled();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(f.calls).toEqual([]);expect(f.chats.size).toBe(0);
});

for(const width of [360,1440])test(`first visit explains wallet access without exposing unavailable editor controls at ${width}px`,async({page},info)=>{
 const f=await fixture(page);await page.setViewportSize({width,height:900});await page.goto(origin+'/?signed-out=1');
 await expect(page.getByRole('log',{name:'Conversation'}).getByRole('button',{name:'Connect wallet',exact:true})).toBeEnabled();
 await expect(page.getByRole('region',{name:'Build your coin'})).toHaveAttribute('data-chat-state','wallet-required');
 await expect(page.getByRole('region',{name:'Coin preview and details'})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Attach image',exact:true})).toHaveCount(0);
 await expect(page.getByLabel('Chat options',{exact:true})).toHaveCount(0);
 const connect=page.getByRole('button',{name:'Connect wallet',exact:true});await connect.focus();await expect(connect).toBeFocused();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 expect(f.calls).toEqual([]);expect(f.chats.size).toBe(0);
 await page.screenshot({path:info.outputPath(`guest-entry-${width}.png`),fullPage:true});
});

test('the visible connect action accepts an empty idea and exposes the active wallet after sign-in',async({page})=>{
 const f=await fixture(page);await page.goto(origin+'/?signed-out=1');
 await page.getByRole('button',{name:'Connect wallet',exact:true}).click();await expect(page.getByRole('alert')).toHaveCount(0);
 await page.getByRole('button',{name:'Finish sample connection',exact:true}).click();
 await expect(page.getByRole('button',{name:/^Connected wallet 0x[a]+\. Manage wallet$/})).toBeVisible();
 await expect(page.getByRole('textbox',{name:'Describe your coin or ask a question'})).toHaveValue('');
 expect(f.calls).toEqual([]);
});

test('the visible connect action preserves the current idea without calling the model',async({page})=>{
 const f=await fixture(page);await page.goto(origin+'/?signed-out=1');
 const box=page.getByRole('textbox',{name:'Describe your coin or ask a question'});
 await expect(box).toBeEditable();await box.fill('Build my hook on Base after I sign in');
 await page.getByRole('button',{name:'Connect wallet',exact:true}).click();
 await page.getByRole('button',{name:'Finish sample connection',exact:true}).click();
 await expect(box).toHaveValue('Build my hook on Base after I sign in');expect(f.calls).toEqual([]);
});

test('a guest idea survives reload and then moves through the explicit sign-in handoff',async({page})=>{
 const f=await fixture(page);await page.goto(origin+'/?signed-out=1');
 const box=page.getByRole('textbox',{name:'Describe your coin or ask a question'});
 await box.fill('A fee that falls over 24 hours');await page.reload();
 await expect(box).toHaveValue('A fee that falls over 24 hours');
 await page.getByRole('button',{name:'Connect wallet',exact:true}).click();
 await page.getByRole('button',{name:'Finish sample connection',exact:true}).click();
 await expect(box).toHaveValue('A fee that falls over 24 hours');
 expect(await page.evaluate(()=>sessionStorage.getItem('programmable.custom-ai.guest-input.v1'))).toBeNull();
 expect(f.calls).toEqual([]);
});

test('an unsubmitted guest idea is not adopted by a newly signed-in account',async({page})=>{
 const f=await fixture(page);await page.goto(origin+'/?signed-out=1');
 const box=page.getByRole('textbox',{name:'Describe your coin or ask a question'});
 await box.fill('Not submitted to this account');
 await page.getByRole('button',{name:'Finish sample connection',exact:true}).click();
 await expect(box).toHaveValue('');
 expect(await page.evaluate(()=>sessionStorage.getItem('programmable.custom-ai.guest-input.v1'))).toBeNull();
 expect(f.calls).toEqual([]);
});

test('editing an idea after cancelling sign-in revokes its earlier pending handoff',async({page})=>{
 const f=await fixture(page);await page.goto(origin+'/?signed-out=1');const box=page.getByRole('textbox',{name:'Describe your coin or ask a question'});
 await expect(box).toBeEditable();await box.fill('Earlier abandoned idea');await box.press('Enter');
 await box.fill('New unsent idea');
 await page.getByRole('button',{name:'Finish sample connection',exact:true}).click();
 await expect(box).toHaveValue('');expect(f.calls).toEqual([]);
 expect([...f.studios.values()].every(studio=>!studio.state.input)).toBe(true);
});
test("a plain launch request uses the checked source without another model call", async ({page}) => {
 const f=await fixture(page),result=checkedFixture();
 f.control.respond=()=>({...result,generalProject:{...result.generalProject,sourceReview:"passed",coinPreparation:{eligible:true,missing:[]},
   entrypoints:[{source:"Token.sol",contract:"Token",role:"token"},{source:"Hook.sol",contract:"Hook",role:"hook"},{source:"Initializer.sol",contract:"Initializer",role:"liquidity"}]}});
 const launchWrites:unknown[]=[];
 await page.route("**/api/custom-ai/general-launch**",async route=>{
  if(route.request().method()!=="GET")launchWrites.push(route.request().postDataJSON());
  await route.fulfill({json:{preparation:null}});
 });
 await page.goto(origin+"?launch");
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});
 await box.fill("Build my hook");await box.press("Enter");
 await expect(page.getByRole("region",{name:"Your built hook"})).toBeVisible();
 await box.fill("Okay, launch it");await box.press("Enter");
 await expect(page.getByText("Add a coin name to continue.",{exact:false})).toBeVisible();
 await expect(page.getByRole("button",{name:"Add coin name",exact:true})).toBeVisible();
 await expect(page.getByRole("textbox",{name:"Name",exact:true})).toBeFocused();
 await expect(box).toHaveValue("");
 await expect.poll(()=>[...f.studios.values()].some(saved=>saved.state.messages.at(-1)?.content.startsWith("Add a coin name"))).toBe(true);
 expect(f.calls).toHaveLength(1);expect(launchWrites).toEqual([]);
 expect([...f.studios.values()].at(-1)?.state.draftId).toBe(f.calls[0].id);
});

test("a changed or unfinished design still sends launch requests through the planner", async ({page}) => {
 const f=await fixture(page),result=checkedFixture(1,false);
 f.control.respond=()=>result;
 await page.goto(origin+"?launch");
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});
 await box.fill("Build my hook");await box.press("Enter");
 await expect(page.getByText(result.reply,{exact:true})).toBeVisible();
 await box.fill("Launch it");await box.press("Enter");
 await expect.poll(()=>f.calls.length).toBe(2);
 expect(f.calls[1].messages.at(-1)?.content).toBe("Launch it");
});

test("one result shows the exact fee curve and opens the actual missing detail", async ({page}, info) => {
 const f=await fixture(page),hash="a".repeat(64),text="Fees fall from 2% to 0.5% over 24 hours";
 const intent:LaunchIntent={version:1,id:"polished-fee",revision:"b".repeat(64),requirements:[{id:"fee",kind:"behavior",text,open:null,origin:{kind:"legacy",sourceHash:hash}}],changes:[],unresolved:[]};
 f.control.respond=()=>({reply:"Long build notes stay available without repeating the result.",intent,change:"applied",setupPatch:{symbol:"FLOW"},draft:{source:"synthetic source",sourceHash:hash,compiled:true,diagnostics:[],
   composable:{chainId:1,specHash:"c".repeat(64),feeds:[],spec:{version:2,requirements:[{id:"fee",text}],creatorShareBps:10000,actions:[],phases:[
     {id:"fade",startsAtSeconds:0,endsAtSeconds:86400,fee:{kind:"ramp",fromBuyBps:200,toBuyBps:50,fromSellBps:200,toSellBps:50,durationSeconds:86400},requirementIds:["fee"]},
     {id:"after",startsAtSeconds:86400,endsAtSeconds:null,fee:{kind:"fixed",buyBps:50,sellBps:50},requirementIds:["fee"]}]}},
   validation:{version:"self-contained-fee-v1",status:"passed",artifactHash:hash,cases:1,samples:[],deployments:[]},verification:{status:"passed",sourceHash:hash,requirements:[text],checks:[],cases:1}}});
 const writes:unknown[]=[];let savedLaunch:unknown=null;
 await page.route("**/api/custom-ai/launch**",async route=>{if(route.request().method()==="POST")writes.push(route.request().postDataJSON());await route.fulfill({json:savedLaunch});});
 await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await box.fill("Build the 24-hour fee curve");await box.press("Enter");
 const result=page.getByRole("region",{name:"Your built hook"});await expect(result).toBeVisible();
 await expect(result.getByRole("img",{name:/Buys: 2% to 0.5%/})).toBeVisible();
 await expect(page.getByText("Long build notes stay available without repeating the result.",{exact:true})).toBeHidden();
 await expect(page.getByRole("button",{name:"Launch coin",exact:true})).toHaveCount(0);
 await page.getByRole("button",{name:"Add coin name",exact:true}).click();await expect(page.getByRole("textbox",{name:"Name",exact:true})).toBeFocused();
 await page.getByRole("textbox",{name:"Name",exact:true}).fill("River");
 await expect(page.getByRole("button",{name:"Add coin image",exact:true})).toHaveCount(1);
 for(const width of [390,1440]){await page.setViewportSize({width,height:900});await result.scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:info.outputPath(`single-result-${width}.png`),fullPage:true});}
 expect(f.calls).toHaveLength(1);expect(writes).toEqual([]);
 savedLaunch={revision:1,session:{id:"confirmed-local-coin",account:"0x"+"a".repeat(40),chainId:1,draftId:f.calls[0].id,sourceHash:hash,
   settings:{name:"River",symbol:"FLOW",quote:"0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",imageURI:"/image.svg",initialBuy:"0.01"},state:"confirmed",steps:[],token:"0x"+"b".repeat(40)}};
 await page.reload();await expect(page.getByText("Published coin",{exact:true})).toBeVisible();
 await expect(result).toHaveCount(0);await expect(page.getByRole("button",{name:"Launch coin",exact:true})).toHaveCount(0);
 expect(writes).toEqual([]);expect(f.calls).toHaveLength(1);
});
async function fixture(page:Page,cacheScope="a".repeat(64)){
 const chats=new Map<string,ConversationItem>(),studios=new Map<string,{revision:number;state:StudioState}>(),jobs=new Map<string,{request:ChatRequest;state:string;result?:ChatResult}>();
 const calls:ChatRequest[]=[],control={delay:false,lostCreates:0,beforeUpdate:undefined as undefined|(()=>Promise<void>),beforeCreate:undefined as undefined|(()=>Promise<void>),beforeList:undefined as undefined|(()=>Promise<void>),listQueries:[] as {q:string;archived:boolean}[],respond:undefined as undefined|((request:ChatRequest)=>ChatResult|undefined),failure:"",otherReads:[] as string[]};
 const key=(account:string,id:string,principal="alice")=>principal+":"+account+":"+id;
 const create=(account:string,id:string,principal="alice")=>{const k=key(account,id,principal);if(!chats.has(k))chats.set(k,{id,account,title:id===LEGACY_CONVERSATION?"Original idea":"New coin",archived:false,revision:1,updatedAt:new Date().toISOString(),createdAt:new Date().toISOString()});return chats.get(k)!;};
 await page.route("**/api/**",async route=>{
  const request=route.request(),url=new URL(request.url()),body=request.method()==="POST"?request.postDataJSON():undefined;
  const principal=request.headers().authorization?.endsWith(":bob")?"bob":"alice";
  if(body&&["/api/custom-ai","/api/custom-ai/studio"].includes(url.pathname)&&request.headers()["x-custom-ai-cache-scope"]!==(principal==="bob"?"b".repeat(64):cacheScope))return route.fulfill({status:409,json:{code:"session_changed",error:"Reload for the current account"}});
  const account=body?.account??url.searchParams.get("account")??"",id=body?.conversationId??url.searchParams.get("conversation")??LEGACY_CONVERSATION,k=key(account,id,principal);
  if(url.pathname==="/api/custom-ai/conversations"){
   if(body?.action==="bootstrap"||body?.action==="create"){const chat=create(account,body.action==="bootstrap"?LEGACY_CONVERSATION:body.id,principal);if(body.action==="create"){await control.beforeCreate?.();if(control.lostCreates>0){control.lostCreates--;return route.abort("failed");}}return route.fulfill({json:{...chat,...(body.action==="bootstrap"?{cacheScope:principal==="bob"?"b".repeat(64):cacheScope}:{})}});}
   if(body?.action==="update"){await control.beforeUpdate?.();const chat=chats.get(key(account,body.id,principal))!;if(body.revision!==chat.revision)return route.fulfill({status:409,json:{error:"Chat changed"}});Object.assign(chat,body.title?{title:body.title,customTitle:true}:{archived:body.archived});chat.revision++;return route.fulfill({json:chat});}
   const one=url.searchParams.get("id");if(one)return route.fulfill({json:chats.get(key(account,one,principal))});
   control.listQueries.push({q:url.searchParams.get("q")??"",archived:url.searchParams.get("archived")==="true"});
   await control.beforeList?.();
   return route.fulfill({json:{conversations:[...chats.entries()].filter(([entry])=>entry.startsWith(principal+":" )).map(([,chat])=>chat).filter(c=>c.account===account&&c.archived===(url.searchParams.get("archived")==="true")&&c.title.toLowerCase().includes((url.searchParams.get("q")??"").toLowerCase()))}});
  }
  if(url.pathname==="/api/custom-ai/studio"){
   if(body){const prev=studios.get(k);if((prev?.revision??0)!==body.revision)return route.fulfill({status:409,json:{error:"Studio changed"}});studios.set(k,{revision:body.revision+1,state:body.state});const chat=chats.get(k)!;if(!chat.customTitle)chat.title=body.state.settings.name||body.state.messages.find((m:{role:string})=>m.role==="user")?.content||chat.title;chat.revision++;if(chat.activeRequest===body.state.contextId)delete chat.activeRequest;return route.fulfill({json:{revision:body.revision+1}});}
   const saved=studios.get(k),chat=chats.get(k),active=chat?.activeRequest?jobs.get(chat.activeRequest):undefined;
   const draft=saved?.state.draftId?jobs.get(saved.state.draftId)?.result:undefined,context=saved?.state.contextId?jobs.get(saved.state.contextId)?.result:undefined;
   const proposal=saved?.state.sourceId?jobs.get(saved.state.sourceId)?.result?.generalProject:undefined;
   return route.fulfill({json:saved?{...saved,draft:draft?.draft,generalProject:draft?.generalProject,intent:context?.intent??draft?.intent,productBlueprint:context?.productBlueprint??draft?.productBlueprint,buildIssue:context?.buildIssue,...(proposal?{sourceRecovery:overviewFromView(saved!.state.sourceId!,proposal)}:{}),...(active&&active.state!=="failed"&&saved.state.contextId!==active.request.id?{activeRequest:active.request}:{})}:null});
  }
  if(url.pathname==="/api/custom-ai"){
   if(body){calls.push(body);const scope=body.conversation,chat=chats.get(key(scope.account,scope.id,principal))!;expect(scope.revision).toBe(studios.get(key(scope.account,scope.id,principal))?.revision);chat.activeRequest=body.id;if(!chat.customTitle)chat.title=body.coin?.name||body.messages.find((m:{role:string})=>m.role==="user")?.content||chat.title;chat.revision++;
    if(control.delay){jobs.set(body.id,{request:body,state:"running"});return route.fulfill({contentType:"text/event-stream",body:'data: {"type":"phase","phase":"building"}\n\n'});}
    const proposed=control.respond?.(body);
    if(control.failure){jobs.set(body.id,{request:body,state:"failed"});return route.fulfill({status:503,json:{code:control.failure,error:"The isolated contract build did not finish. Your source package is saved.",requestState:"failed"}});}
    const result=proposed??{reply:`Reply for ${body.messages.at(-1).content}`,change:"unchanged" as const};jobs.set(body.id,{request:body,state:"completed",result});return route.fulfill({json:result});
   }
   const job=jobs.get(url.searchParams.get("id")!);return route.fulfill({json:{id:job?.request.id,...job,phase:"building",heartbeatAt:Date.now()}});
  }
  if(url.pathname.endsWith("/usage"))return route.fulfill({json:{available:true,active:0,hourly:{used:0,limit:100,remaining:100,resetsAt:Date.now()+100000},daily:{used:0,limit:100,remaining:100,resetsAt:Date.now()+100000},resumesAt:0}});
  control.otherReads.push(url.pathname);return route.fulfill({json:{versions:[],requests:[]}});
 });
 return {chats,studios,jobs,calls,control};
}
test("a failed declaration can resume after reopening without another automatic build",async({page})=>{
 const f=await fixture(page),intent=generalFixture().intent;
 f.control.respond=()=>({reply:"The saved build stopped before source generation.",intent,change:"blocked",buildIssue:{stage:"scenarios",code:"invalid-declaration"}});
 await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});
 await expect(box).toBeEditable();await box.fill("Build the saved counter hook");await box.press("Enter");
 const resume=page.getByRole("button",{name:"Continue building",exact:true});await expect(resume).toBeEnabled();
 await box.fill("Keep this unsent change");await expect.poll(()=>[...f.studios.values()].some(s=>s.state.input==="Keep this unsent change")).toBe(true);
 await page.reload();await expect(box).toHaveValue("Keep this unsent change");await expect(resume).toBeDisabled();expect(f.calls).toHaveLength(1);
 await box.fill("");await resume.click();await expect.poll(()=>f.calls.length).toBe(2);expect(f.calls[1].messages.at(-1)?.content).toContain("Keep every saved rule unchanged");
});
test("a submitted signed-out idea survives connection in its own private chat",async({page})=>{
 const f=await fixture(page),account="0x"+"a".repeat(40),oldKey="alice:"+account+":"+LEGACY_CONVERSATION,now=new Date().toISOString();
 f.chats.set(oldKey,{id:LEGACY_CONVERSATION,account,title:"Existing private coin",archived:false,revision:1,createdAt:now,updatedAt:now});
 const old:StudioState={settings:{...EMPTY_COIN_SETUP,name:"Existing private coin",symbol:"OLD"},messages:[{role:"user",content:"Earlier private rules"}],input:"Earlier unsent message"};
 f.studios.set(oldKey,{revision:1,state:old});await page.goto(origin+"?signed-out=1");
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await box.fill("A new idea before connecting");await box.press("Enter");
 expect(f.calls).toHaveLength(0);
 await page.getByRole("button",{name:"Finish sample connection",exact:true}).click();
 await expect(box).toHaveValue("A new idea before connecting");
 expect(f.calls).toHaveLength(0);
 await expect.poll(()=>[...f.studios.entries()].find(([key])=>key!==oldKey)?.[1].state.input).toBe("A new idea before connecting");
 await page.reload();await expect(box).toHaveValue("A new idea before connecting");expect(f.calls).toHaveLength(0);
 await box.press("Enter");await expect(page.getByText("Reply for A new idea before connecting",{exact:true})).toBeVisible();
 expect(f.calls).toHaveLength(1);expect(f.calls[0].messages).toEqual([{role:"user",content:"A new idea before connecting"}]);
 expect(f.calls[0].conversation?.id).not.toBe(LEGACY_CONVERSATION);expect(f.calls[0].coin).toEqual(EMPTY_COIN_SETUP);
 expect(f.studios.get(oldKey)).toEqual({revision:1,state:old});
 await page.getByRole("button",{name:"Chats",exact:true}).click();await page.getByRole("button",{name:/^Existing private coin/}).click();
 await expect(box).toHaveValue("Earlier unsent message");
});
test("a principal switch during sign-in bootstrap cannot receive the pending prompt",async({page})=>{
 const f=await fixture(page);await page.goto(origin+"?signed-out=1");const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});
 await expect(box).toBeEditable();await box.fill("Only for the first connected identity");await box.press("Enter");
 let release!:()=>void,started=false;const gate=new Promise<void>(resolve=>{release=resolve;});f.control.beforeCreate=async()=>{started=true;await gate;};
 try{
  await page.getByRole("button",{name:"Finish sample connection",exact:true}).click();await expect.poll(()=>started).toBe(true);
  await page.getByRole("button",{name:"Switch sample identity",exact:true}).click();await expect(box).toBeEditable();await expect(box).toHaveValue("");
  release();expect(f.calls).toHaveLength(0);expect([...f.studios.entries()].filter(([key])=>key.startsWith("bob:")).every(([,value])=>!value.state.input)).toBe(true);
 }finally{release();}
});
test("signed-out submission rejects a secret before opening any private chat",async({page})=>{
 const f=await fixture(page);await page.goto(origin+"?signed-out=1");const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});
 await expect(box).toBeEditable();const secret="-----BEGIN PRIVATE KEY----- synthetic fixture";await box.fill(secret);await box.press("Enter");
 await expect(page.getByRole("alert")).toContainText("secret key");await expect(box).toHaveValue(secret);expect(f.calls).toHaveLength(0);expect(f.chats.size).toBe(0);
 await box.fill("");await page.getByRole("button",{name:"Finish sample connection",exact:true}).click();await expect(box).toHaveValue("");expect(f.chats.size).toBe(1);
});
test("a signed-out browser copy is not treated as a current sign-in prompt",async({page})=>{
 const f=await fixture(page);await page.goto(origin+"?signed-out=1");const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await page.evaluate(async()=>{
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open("programmable-custom-ai-v1",1);r.onupgradeneeded=()=>r.result.createObjectStore("drafts");r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  await new Promise<void>((resolve,reject)=>{const tx=db.transaction("drafts","readwrite");tx.objectStore("drafts").put(JSON.stringify({version:1,messages:[{role:"user",content:"Old anonymous rules"}],input:"Old anonymous input"}),"programmable.custom-ai.studio.v1:signed-out");tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);});db.close();
 });
 await page.reload();await expect(box).toBeEditable();await expect(box).toHaveValue("");await expect(page.getByText("Old anonymous rules",{exact:true})).toHaveCount(0);
 await page.getByRole("button",{name:"Finish sample connection",exact:true}).click();await expect(box).toHaveValue("");expect(f.chats.size).toBe(1);expect(f.calls).toHaveLength(0);
});
test("authenticated chat reads do not wait for an unfinished signing connector",async({page})=>{
 const f=await fixture(page);await page.goto(origin+"?signer-loading=1");const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});
 await expect(box).toBeEditable();await box.fill("Private unsent idea while the signer connects");
 await expect.poll(()=>[...f.studios.values()].some(value=>value.state.input==="Private unsent idea while the signer connects")).toBe(true);
 await page.reload();await expect(box).toHaveValue("Private unsent idea while the signer connects");expect(f.calls).toHaveLength(0);
});
test("a signed-out prompt can connect without waiting for transaction readiness",async({page})=>{
 const f=await fixture(page);await page.goto(origin+"?signed-out=1&signer-loading=1");const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});
 await expect(box).toBeEditable();await box.fill("First idea without a signer");await box.press("Enter");
 await page.getByRole("button",{name:"Finish sample connection",exact:true}).click();await expect(box).toHaveValue("First idea without a signer");expect(f.calls).toHaveLength(0);
});
test("general source restores compactly and reads complete code only when explicitly opened",async({page},info)=>{
 const f=await fixture(page),result=generalFixture();f.control.respond=()=>result;let sourceReads=0;
 await page.route("**/api/custom-ai/projects?**",route=>{
  expect(new URL(route.request().url()).searchParams.get("view")).toBe("source");
  sourceReads++;
  return route.fulfill({json:{requestId:f.calls[0].id,project:{hash:result.generalProject.projectHash,sources:{"Counter.sol":{content:"pragma solidity 0.8.26; contract Counter { uint256 public value; }"}}}}});
 });
 await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await box.fill("Build a general counter contract");await box.press("Enter");await expect(page.getByText("Built",{exact:true})).toBeVisible();
 await expect(page.getByRole("button",{name:"Launch coin",exact:true})).toBeDisabled();expect(sourceReads).toBe(0);
 await box.fill("Keep this unsent source edit");await expect.poll(()=>[...f.studios.values()].some(s=>s.state.input==="Keep this unsent source edit")).toBe(true);
 f.control.otherReads=[];await page.reload();await expect(box).toHaveValue("Keep this unsent source edit");await expect(page.getByText("Built",{exact:true})).toBeVisible();
 expect(f.calls).toHaveLength(1);expect(sourceReads).toBe(0);expect(f.control.otherReads.filter(path=>path.endsWith("/launch")||path.endsWith("/readiness"))).toHaveLength(0);
 const source=page.getByRole("region",{name:"Contract source",exact:true});await source.locator("summary",{hasText:"View saved source"}).click();
 await expect(source.getByText("Counter.sol",{exact:true})).toBeVisible();expect(sourceReads).toBe(1);
 await source.locator("summary",{hasText:"View saved source"}).click();await source.locator("summary",{hasText:"View saved source"}).click();expect(sourceReads).toBe(1);
 const download=page.waitForEvent("download");await source.getByRole("button",{name:"Download source project"}).click();expect((await download).suggestedFilename()).toMatch(/^programmable-source-/);
 for(const width of [360,768,1440]){await page.setViewportSize({width,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:info.outputPath(`general-source-${width}.png`),fullPage:true});}
});
test("compile-only recovery keeps the working source, unsent text and pending request without fake chat turns",async({page})=>{
 const f=await fixture(page),first=generalFixture(),second=generalFixture(2);let inferenceRequests=0;
 f.control.respond=request=>{if(request.intent==="compile"){f.control.failure="";return second;}inferenceRequests++;if(inferenceRequests===1)return first;f.control.failure="project-compiler";return undefined;};
 await page.route("**/api/custom-ai/projects?**",route=>route.fulfill({json:{requestId:f.calls[1].id,projectHash:second.generalProject.projectHash,chainId:1,intentRevision:second.intent.revision,compiler:second.generalProject.compiler,sourceFiles:1,sourceBytes:240,compilation:"pending",diagnostics:[]}}));
 await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await box.fill("Build a general counter");await box.press("Enter");await expect(page.getByText("Built",{exact:true})).toBeVisible();
 const change="Add a read helper";await box.fill(change);await box.press("Enter");
 const recovery=page.getByRole("region",{name:"Saved source recovery"});await expect(recovery).toBeVisible();await expect(box).toHaveValue(change);
 expect([...f.studios.values()][0].state.draftId).toBe(f.calls[0].id);
 await box.fill("Keep this other unsent change");await recovery.getByRole("button",{name:"Retry saved build"}).click();
 await expect(recovery).toHaveCount(0);await expect(box).toHaveValue("Keep this other unsent change");
 await expect.poll(()=>[...f.studios.values()][0].state.draftId).toBe(f.calls[2].id);
 expect(f.calls[2]).toMatchObject({intent:"compile",messages:[],compilationOf:{id:f.calls[1].id,projectHash:second.generalProject.projectHash}});
 expect([...f.studios.values()][0].state.pendingChange).toBeUndefined();
 expect([...f.studios.values()][0].state.messages).toEqual([{role:"user",content:"Build a general counter"},{role:"assistant",content:first.reply}]);
 await page.reload();await expect(box).toHaveValue("Keep this other unsent change");await expect(page.getByText("Built",{exact:true})).toBeVisible();
 expect(inferenceRequests).toBe(2);expect(f.calls).toHaveLength(3);
});
test("changing a checked fee draft to another route removes its ready card",async({page})=>{
 const f=await fixture(page),hash="a".repeat(64),text="Charge 3% on buys and sells";
 const intent:LaunchIntent={version:1,id:"fee-draft",revision:"b".repeat(64),requirements:[{id:"fee",kind:"behavior",text,open:null,origin:{kind:"legacy",sourceHash:hash}}],changes:[],unresolved:[]};
 f.control.respond=()=>({reply:"The fee hook is saved.",intent,change:"applied",draft:{source:"synthetic source",sourceHash:hash,compiled:true,diagnostics:[],validation:{version:"self-contained-fee-v1",status:"passed",artifactHash:hash,cases:1,samples:[],deployments:[]},verification:{status:"passed",sourceHash:hash,requirements:[text],checks:[],cases:1}}} as unknown as ChatResult);
 await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await box.fill("Build my fee hook");await box.press("Enter");await expect(page.getByRole("region",{name:"Your built hook"})).toBeVisible();
 await page.locator("summary").filter({hasText:"Coin details"}).click();
 await page.getByRole("button",{name:"Base",exact:true}).click();await expect(page.getByRole("region",{name:"Your built hook"})).toHaveCount(0);
 await page.locator("summary").filter({hasText:"Coin details"}).click();
 await page.getByRole("button",{name:"HyperEVM",exact:true}).click();await expect(page.getByRole("region",{name:"Your built hook"})).toHaveCount(0);
 await page.getByRole("button",{name:"Ethereum",exact:true}).click();await expect(page.getByRole("region",{name:"Your built hook"})).toBeVisible();
 expect(f.calls).toHaveLength(1);
});
test("general source diagnostics stay a separate proposal until explicitly selected for editing",async({page})=>{
 const f=await fixture(page);let n=0;f.control.respond=()=>++n===1?generalFixture():generalFixture(2,false);
 await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await box.fill("Build a general counter");await box.press("Enter");await expect(page.getByText("Built",{exact:true})).toBeVisible();
 await box.fill("Add a read helper");await box.press("Enter");const recovery=page.getByRole("region",{name:"Saved source recovery"});await expect(recovery).toBeVisible();
 await expect.poll(()=>[...f.studios.values()][0].state.sourceId).toBe(f.calls[1].id);expect([...f.studios.values()][0].state.draftId).toBe(f.calls[0].id);
 await expect(recovery.getByRole("button",{name:"Retry saved build"})).toHaveCount(0);
 await recovery.getByRole("button",{name:"Edit this source"}).click();await expect(recovery).toHaveCount(0);await expect(page.getByText("Needs an update",{exact:true})).toBeVisible();
 await expect.poll(()=>[...f.studios.values()][0].state.draftId).toBe(f.calls[1].id);expect(f.calls).toHaveLength(2);
});
test("a failed declared contract check preserves the working source and can be explicitly edited",async({page})=>{
 const f=await fixture(page);let n=0;f.control.respond=()=>++n===1?checkedFixture():checkedFixture(2,false);
 await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await box.fill("Build the complete counter");await box.press("Enter");await expect(page.getByText("Built",{exact:true})).toBeVisible();
 await box.fill("Add a read helper");await box.press("Enter");const recovery=page.getByRole("region",{name:"Saved source recovery"});await expect(recovery).toBeVisible();
 await expect.poll(()=>[...f.studios.values()][0].state.sourceId).toBe(f.calls[1].id);expect([...f.studios.values()][0].state.draftId).toBe(f.calls[0].id);
 await expect(recovery.getByRole("button",{name:"Resume contract checks"})).toHaveCount(0);await recovery.locator("summary",{hasText:"A declared contract check failed"}).click();await expect(recovery.getByText("The declared increment did not match.",{exact:true})).toBeVisible();
 await page.reload();await expect(recovery).toBeVisible();expect(f.calls).toHaveLength(2);
 await recovery.getByRole("button",{name:"Edit this source"}).click();await expect(recovery).toHaveCount(0);await expect(page.getByText("Needs an update",{exact:true})).toBeVisible();
 await expect.poll(()=>[...f.studios.values()][0].state.draftId).toBe(f.calls[1].id);expect(f.calls).toHaveLength(2);
});
test("resuming saved contract checks preserves the unsent input and does not request another generation",async({page})=>{
 const f=await fixture(page);let modelRequests=0;
 f.control.respond=request=>{if(request.intent==="compile"){f.control.failure="";return checkedFixture(2);}if(++modelRequests===1)return checkedFixture();f.control.failure="behavior-worker";return undefined;};
 await page.route("**/api/custom-ai/projects?**",route=>route.fulfill({json:{requestId:f.calls[1].id,projectHash:generalFixture(2).generalProject.projectHash,chainId:1,intentRevision:generalFixture(2).intent.revision,
  compiler:generalFixture(2).generalProject.compiler,sourceFiles:1,sourceBytes:240,compilation:"compiled",artifactHash:generalFixture(2).generalProject.artifactHash,blueprintId:checkedFixture().generalProject.blueprintId,diagnostics:[]}}));
 await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();await box.fill("Build the complete counter");await box.press("Enter");await expect(page.getByText("Built",{exact:true})).toBeVisible();
 await box.fill("Add a read helper");await box.press("Enter");const recovery=page.getByRole("region",{name:"Saved source recovery"});await expect(recovery).toBeVisible();
 await box.fill("Keep this newer unsent idea");await recovery.getByRole("button",{name:"Resume contract checks"}).click();await expect(recovery).toHaveCount(0);await expect(box).toHaveValue("Keep this newer unsent idea");
 await expect.poll(()=>[...f.studios.values()][0].state.draftId).toBe(f.calls[2].id);expect(f.calls[2]).toMatchObject({intent:"compile",messages:[]});expect(modelRequests).toBe(2);expect(f.calls).toHaveLength(3);
 await page.reload();await expect(box).toHaveValue("Keep this newer unsent idea");expect(f.calls).toHaveLength(3);
});
test("four-chain source settings retain native currency and never load a foreign fee core",async({page},info)=>{
 const f=await fixture(page);await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await page.locator("summary").filter({hasText:"Coin details"}).click();
 for(const name of ["Ethereum","Robinhood","Base","HyperEVM"])await expect(page.getByRole("button",{name,exact:true})).toBeVisible();
 await page.getByRole("textbox",{name:"Initial buy",exact:true}).fill("2");f.control.otherReads=[];
 await page.getByRole("button",{name:"Base",exact:true}).click();await expect(page.locator("summary").filter({hasText:"Coin details"})).toContainText("Base");
 // Changing from the fixed core to the general preview remounts its details.
 await page.locator("summary").filter({hasText:"Coin details"}).click();await expect(page.getByRole("button",{name:"Pair ETH",exact:true})).toBeVisible();
 await page.getByRole("button",{name:"HyperEVM",exact:true}).click();await expect(page.getByRole("button",{name:"Pair HYPE",exact:true})).toBeVisible();
 await expect(page.getByRole("textbox",{name:"Initial buy",exact:true})).toHaveValue("");await page.getByRole("textbox",{name:"Initial buy",exact:true}).fill("0.2");
 const metadata={description:"A public coin following its saved volume rule.",website:"https://example.com/",x:"https://x.com/example_coin"};
 await page.getByRole("textbox",{name:"Public description",exact:true}).fill(metadata.description);
 await page.getByRole("textbox",{name:"Project website",exact:true}).fill(metadata.website);
 await page.getByRole("textbox",{name:"X profile",exact:true}).fill(metadata.x);
 await expect.poll(()=>[...f.studios.values()][0]?.state.settings).toMatchObject({chainId:999,pairToken:"HYPE",initialBuy:"0.2",...metadata});
 await page.reload();await expect(box).toBeEditable();await expect(page.locator("summary").filter({hasText:"Coin details"})).toContainText("HyperEVM");
 await page.locator("summary").filter({hasText:"Coin details"}).click();await expect(page.getByRole("button",{name:"Pair HYPE",exact:true})).toBeVisible();
 await expect(page.getByRole("textbox",{name:"Initial buy",exact:true})).toHaveValue("0.2");
 await expect(page.getByRole("textbox",{name:"Public description",exact:true})).toHaveValue(metadata.description);
 await expect(page.getByRole("textbox",{name:"Project website",exact:true})).toHaveValue(metadata.website);
 await expect(page.getByRole("textbox",{name:"X profile",exact:true})).toHaveValue(metadata.x);
 await page.getByRole("textbox",{name:"Public description",exact:true}).focus();await page.keyboard.press("Tab");
 await expect(page.getByRole("textbox",{name:"Project website",exact:true})).toBeFocused();await page.keyboard.press("Tab");
 await expect(page.getByRole("textbox",{name:"X profile",exact:true})).toBeFocused();
 for(const width of [360,1440]){await page.setViewportSize({width,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:info.outputPath(`four-chain-${width}.png`),fullPage:true});}
 expect(f.control.otherReads.filter(path=>path.endsWith("/launch")||path.endsWith("/readiness"))).toHaveLength(0);expect(f.calls).toHaveLength(0);
});
test("metadata-only edits survive online save and reload without changing the chain",async({page})=>{
 const f=await fixture(page);
 f.studios.set(`alice:0x${"a".repeat(40)}:${LEGACY_CONVERSATION}`,{revision:1,state:{settings:{...EMPTY_COIN_SETUP,chainId:8453},messages:[]}});
 await page.goto(origin);
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await page.locator("summary").filter({hasText:"Coin details"}).click();
 const metadata={description:"A coin with a transparent fee schedule for its holders.",website:"https://example.com/coin",x:"https://x.com/example_coin"};
 await page.getByRole("textbox",{name:"Public description",exact:true}).fill(metadata.description);
 await page.getByRole("textbox",{name:"Project website",exact:true}).fill(metadata.website);
 await page.getByRole("textbox",{name:"X profile",exact:true}).fill(metadata.x);
 await expect.poll(()=>[...f.studios.values()][0]?.state.settings).toMatchObject(metadata);
 await page.reload();await expect(box).toBeEditable();await page.locator("summary").filter({hasText:"Coin details"}).click();
 await expect(page.getByRole("textbox",{name:"Public description",exact:true})).toHaveValue(metadata.description);
 await expect(page.getByRole("textbox",{name:"Project website",exact:true})).toHaveValue(metadata.website);
 await expect(page.getByRole("textbox",{name:"X profile",exact:true})).toHaveValue(metadata.x);
 expect(f.calls).toHaveLength(0);
});
test("retrying a lost create response opens the same chat without making another one",async({page})=>{
 const f=await fixture(page);await page.goto(origin);
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 f.control.lostCreates=1;await openChatLibrary(page);await page.getByRole("button",{name:"New chat",exact:true}).click();
 await expect(page.getByRole("region",{name:"Your saved chats"}).getByRole("alert")).toBeVisible();
 expect(f.chats.size).toBe(2);const created=[...f.chats.values()].find(chat=>chat.id!==LEGACY_CONVERSATION)!;
 await page.getByRole("button",{name:"New chat",exact:true}).click();await expect(box).toBeEditable();
 await box.fill("This is the retried chat");
 await expect.poll(()=>[...f.studios.entries()].some(([key,saved])=>key.endsWith(created.id)&&saved.state.input==="This is the retried chat")).toBe(true);
 expect(f.chats.size).toBe(2);expect(f.calls).toHaveLength(0);
});
test("a delayed chat list refresh keeps the lost-create recovery error visible",async({page})=>{
 const f=await fixture(page);await page.goto(origin);
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 const now=new Date();await page.clock.install({time:now});await page.clock.pauseAt(new Date(now.getTime()+1000));
 const lists=f.control.listQueries.length;f.control.lostCreates=1;
 await openChatLibrary(page);await page.getByRole("button",{name:"New chat",exact:true}).click();
 const alert=page.getByRole("region",{name:"Your saved chats"}).getByRole("alert");await expect(alert).toBeVisible();
 await page.clock.runFor(300);await expect.poll(()=>f.control.listQueries.length).toBeGreaterThanOrEqual(lists+2);
 await expect(alert).toBeVisible();await page.clock.resume();
 expect(f.chats.size).toBe(2);expect(f.calls).toHaveLength(0);
});
test("opening the recovered chat clears the pending create before the next new coin",async({page})=>{
 const f=await fixture(page);await page.goto(origin);
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 f.control.lostCreates=1;await openChatLibrary(page);await page.getByRole("button",{name:"New chat",exact:true}).click();
 const library=page.getByRole("region",{name:"Your saved chats"});await expect(library.getByRole("alert")).toBeVisible();
 await library.getByRole("button",{name:/^New coin/}).click();
 await box.fill("Work in the recovered chat");
 await openChatLibrary(page);await page.getByRole("button",{name:"New chat",exact:true}).click();await expect(box).toHaveValue("");
 expect(f.chats.size).toBe(3);expect(f.calls).toHaveLength(0);
});
test("a temporary read failure keeps the selected chat and its unsent draft on reload", async ({ page }) => {
  const f = await fixture(page);
  const account = "0x" + "a".repeat(40);
  const savedId = "901497dd-a9ff-4d7b-87a0-ed2cfd63bff3";
  const now = new Date().toISOString();
  const recent = { id: LEGACY_CONVERSATION, account, title: "Recent coin", archived: false, revision: 1, createdAt: now, updatedAt: now };
  const saved = { ...recent, id: savedId, title: "Earlier coin" };
  for (const [item, input] of [[recent, "More recent draft"], [saved, "My earlier draft"]] as const) {
    const key = "alice:" + account + ":" + item.id;
    f.chats.set(key, item);
    f.studios.set(key, { revision: 1, state: { settings: EMPTY_COIN_SETUP, messages: [], input } });
  }
  await page.goto(origin);
  const composer = page.getByRole("textbox", { name: "Describe your coin or ask a question" });
  await expect(composer).toHaveValue("More recent draft");
  await openChatLibrary(page);
  await page.getByRole("button", { name: /^Earlier coin/ }).click();
  await expect(composer).toHaveValue("My earlier draft");

  let detailStatus = 503;
  const reads: string[] = [];
  await page.route("**/api/custom-ai/conversations?**", async route => {
    if (new URL(route.request().url()).searchParams.get("id") === savedId) {
      reads.push("selected");
      if (detailStatus === 200) return route.fallback();
      const json = detailStatus === 404
        ? { code: "missing", error: "That chat was not found." }
        : { code: "unavailable", error: "Please retry the saved chat." };
      return route.fulfill({ status: detailStatus, json });
    }
    reads.push("list");
    return route.fulfill({ json: { conversations: [recent], cursor: "next-page" } });
  });
  await page.reload();
  const retry = page.getByRole("button", { name: "Reload chats" });
  await expect.poll(async () => {
    if (await retry.isVisible()) return "retry";
    if (await composer.isVisible()) return composer.inputValue();
    return "loading";
  }).toBe("retry");
  await expect(composer).toHaveCount(0);
  expect(reads.splice(0)).toEqual(["selected"]);

  detailStatus = 200;
  await retry.click();
  await expect(composer).toHaveValue("My earlier draft");
  expect(reads.splice(0)).toEqual(["selected"]);

  detailStatus = 404;
  await page.reload();
  await expect(composer).toHaveValue("More recent draft");
  expect(reads).toEqual(["selected", "list"]);
  expect(f.calls).toHaveLength(0);
});

test("waits for the initial saved-chat selection before enabling a new chat",async({page})=>{
 const f=await fixture(page);let started=false,release!:()=>void;const pending=new Promise<void>(resolve=>{release=resolve;});
 f.control.beforeList=async()=>{started=true;await pending;};
 try{
  await page.goto(origin);await expect.poll(()=>started).toBe(true);
  const create=page.getByRole("button",{name:"New chat",exact:true,includeHidden:true});await expect(create).toBeDisabled();
  release();await expect(page.getByRole("textbox",{name:"Describe your coin or ask a question"})).toBeEditable();await expect(create).toBeEnabled();
 }finally{release();}
});
test("keeps existing chat actions usable while the list refreshes",async({page})=>{
 const f=await fixture(page);await page.goto(origin);await expect(page.getByRole("textbox",{name:"Describe your coin or ask a question"})).toBeEditable();
 let release!:()=>void;const pending=new Promise<void>(resolve=>{release=resolve;});let started=false;
 f.control.beforeList=async()=>{started=true;await pending;};
 try{
  await openChatLibrary(page);await expect.poll(()=>started).toBe(true);
  const rename=page.getByRole("button",{name:"Rename Original idea",exact:true});await expect(rename).toBeEnabled();await rename.click();
  await expect(page.getByRole("textbox",{name:"Chat name"})).toBeEditable();
  await page.getByRole("textbox",{name:"Chat name"}).fill("Name survives refresh");release();
  await expect(page.getByRole("textbox",{name:"Chat name"})).toHaveValue("Name survives refresh");
  await page.getByRole("button",{name:"Save chat name"}).click();
  await expect.poll(()=>[...f.chats.values()].find(c=>c.id===LEGACY_CONVERSATION)?.title).toBe("Name survives refresh");
 }finally{release();}
});
test("separate chats keep unsent text through switches and reload; names and archive are recoverable",async({page},info)=>{
 const f=await fixture(page);await page.goto(origin);
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();await box.fill("Keep this original unsent idea");
 await openChatLibrary(page);await page.getByRole("button",{name:"New chat",exact:true}).dblclick();await expect(box).toHaveValue("");expect(f.chats.size).toBe(2);await box.fill("Second private idea");
 await page.getByRole("button",{name:"Chats",exact:true}).click();await page.getByRole("button",{name:/^Original idea/}).click();await expect(box).toHaveValue("Keep this original unsent idea");
 await page.reload();await expect(box).toHaveValue("Keep this original unsent idea");
 await page.getByRole("button",{name:"Chats",exact:true}).click();const original=[...f.chats.values()].find(c=>c.id===LEGACY_CONVERSATION)!;
 await page.getByRole("button",{name:`Rename ${original.title}`,exact:true}).click();await page.getByRole("textbox",{name:"Chat name"}).fill("London rain");await page.getByRole("button",{name:"Save chat name"}).click();
 await page.getByRole("searchbox",{name:"Search your chats"}).fill("London");await expect(page.getByRole("button",{name:/London rain/}).first()).toBeVisible();
 await page.getByRole("button",{name:"Archive London rain",exact:true}).click();
 await expect.poll(()=>[...f.chats.values()].find(c=>c.id===LEGACY_CONVERSATION)?.archived).toBe(true);
 await page.getByRole("checkbox",{name:"Show archived"}).check();await expect(page.getByRole("button",{name:"Restore London rain",exact:true})).toBeVisible();
 await page.getByRole("button",{name:"Restore London rain",exact:true}).click();await page.getByRole("checkbox",{name:"Show archived"}).uncheck();await page.getByRole("button",{name:/^London rain/}).click();await expect(box).toHaveValue("Keep this original unsent idea");
 for(const width of [360,768,1440]){await page.setViewportSize({width,height:900});await page.getByRole("button",{name:"Chats",exact:true}).click();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);const panel=await page.getByRole("region",{name:"Your saved chats"}).boundingBox();expect(panel).not.toBeNull();expect(panel!.x).toBeGreaterThanOrEqual(0);expect(panel!.x+panel!.width).toBeLessThanOrEqual(width);await page.screenshot({path:info.outputPath(`history-${width}.png`),fullPage:true});await page.keyboard.press("Escape");await expect(page.getByRole("button",{name:"Chats",exact:true})).toBeFocused();}
 expect(f.calls).toHaveLength(0);
});
test("switching during a reply isolates its receiver and returning resumes it without POST",async({page})=>{
 const f=await fixture(page);await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 f.control.delay=true;await box.fill("First chat request");await box.press("Enter");await expect.poll(()=>f.calls.length).toBe(1);
 await page.getByRole("button",{name:"Chats",exact:true}).click();await page.getByRole("button",{name:"New chat",exact:true}).click();await expect(box).toBeEditable();await expect(box).toHaveValue("");
 const first=f.jobs.get(f.calls[0].id)!;first.state="completed";first.result={reply:"Saved first chat reply",change:"unchanged"};
 f.control.delay=false;await box.fill("Second chat request");await box.press("Enter");await expect(page.getByText("Reply for Second chat request",{exact:true})).toBeVisible();await expect(page.getByText("Saved first chat reply",{exact:true})).toHaveCount(0);
 await page.getByRole("button",{name:"Chats",exact:true}).click();await page.getByRole("button",{name:/^First chat request/}).click();await expect(page.getByText("Saved first chat reply",{exact:true})).toHaveCount(1);
 expect(f.calls).toHaveLength(2);expect(f.calls[0].conversation?.id).not.toBe(f.calls[1].conversation?.id);
});
test("changing the selected wallet keeps private chat inputs separate",async({page})=>{
 const f=await fixture(page);await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();await box.fill("Only for wallet A");
 await page.getByRole("button",{name:"Switch sample wallet",exact:true}).click();await expect(box).toBeEditable();await expect(box).toHaveValue("");await box.fill("Only for wallet B");
 await page.getByRole("button",{name:"Switch sample wallet",exact:true}).click();await expect(box).toHaveValue("Only for wallet A");await page.reload();await expect(box).toHaveValue("Only for wallet A");
 expect(f.calls).toHaveLength(0);expect(new Set([...f.chats.values()].map(c=>c.account)).size).toBe(2);
});
test("restoring a chat uses the latest archive filter after a delayed write",async({page})=>{
 const f=await fixture(page);await page.goto(origin);await expect(page.getByRole("textbox",{name:"Describe your coin or ask a question"})).toBeEditable();
 await openChatLibrary(page);await page.getByRole("button",{name:"New chat",exact:true}).click();await page.getByRole("button",{name:"Chats",exact:true}).click();
 await page.getByRole("button",{name:"Archive Original idea",exact:true}).click();
 await page.getByRole("checkbox",{name:"Show archived"}).check();await expect(page.getByRole("button",{name:"Restore Original idea",exact:true})).toBeVisible();
 let release!:()=>void,started=false;const gate=new Promise<void>(resolve=>{release=resolve;});f.control.beforeUpdate=async()=>{started=true;await gate;};
 try{
  await page.getByRole("button",{name:"Restore Original idea",exact:true}).click();await expect.poll(()=>started).toBe(true);
  await page.getByRole("checkbox",{name:"Show archived"}).uncheck();await expect.poll(()=>f.control.listQueries.at(-1)?.archived).toBe(false);
  release();await expect(page.getByRole("button",{name:/^Original idea/,exact:false})).toBeVisible();
  await expect(page.getByRole("checkbox",{name:"Show archived"})).not.toBeChecked();expect(f.control.listQueries.at(-1)?.archived).toBe(false);expect(f.calls).toHaveLength(0);
 }finally{release();}
});
test("keeps both names when another session renames the chat during an edit", async ({ page }) => {
 const f = await fixture(page);
 await page.goto(origin);
 await expect(page.getByRole("textbox", {name:"Describe your coin or ask a question"})).toBeEditable();
 await page.getByRole("button", {name:"Chats", exact:true}).click();
 await page.getByRole("button", {name:"Rename Original idea", exact:true}).click();
 const name = page.getByRole("textbox", {name:"Chat name"});
 const save = page.getByRole("button", {name:"Save chat name"});
 await name.fill("My desktop name");
 const stored = [...f.chats.values()].find(chat => chat.id === LEGACY_CONVERSATION)!;
 Object.assign(stored, {title:"My phone name", customTitle:true, revision:stored.revision + 1});
 const alert = page.getByRole("alert").filter({hasText:"My phone name"});
 await save.click();
 await expect.poll(async () => stored.title === "My desktop name" || await alert.isVisible()).toBe(true);
 expect(stored.title).toBe("My phone name");
 await expect(name).toHaveValue("My desktop name");
 await expect(alert).toBeVisible();
 await save.click();
 await expect.poll(() => stored.title).toBe("My desktop name");
 await expect(page.getByRole("button", {name:/^My desktop name/})).toBeVisible();
 expect(f.calls).toHaveLength(0);
});

test("renaming a chat refreshes the latest search instead of the search at submission",async({page})=>{
 const f=await fixture(page);await page.goto(origin);await expect(page.getByRole("textbox",{name:"Describe your coin or ask a question"})).toBeEditable();
 await page.getByRole("button",{name:"Chats",exact:true}).click();await page.getByRole("button",{name:"Rename Original idea",exact:true}).click();
 await page.getByRole("textbox",{name:"Chat name"}).fill("London rain");
 let release!:()=>void,started=false;const gate=new Promise<void>(resolve=>{release=resolve;});f.control.beforeUpdate=async()=>{started=true;await gate;};
 try{
  await page.getByRole("button",{name:"Save chat name",exact:true}).click();await expect.poll(()=>started).toBe(true);
  await page.getByRole("searchbox",{name:"Search your chats"}).fill("London");await expect.poll(()=>f.control.listQueries.at(-1)?.q).toBe("London");
  release();await expect(page.getByRole("button",{name:/^London rain/})).toBeVisible();
  await expect(page.getByRole("searchbox",{name:"Search your chats"})).toHaveValue("London");expect(f.control.listQueries.at(-1)?.q).toBe("London");expect(f.calls).toHaveLength(0);
 }finally{release();}
});
test("archiving the current chat cannot select an archived replacement",async({page})=>{
 const f=await fixture(page);await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();await box.fill("Keep the archived draft");
 await page.getByRole("button",{name:"Chats",exact:true}).click();
 let release!:()=>void,started=false;const gate=new Promise<void>(resolve=>{release=resolve;});f.control.beforeUpdate=async()=>{started=true;await gate;};
 try{
  await page.getByRole("button",{name:"Archive Original idea",exact:true}).click();await expect.poll(()=>started).toBe(true);
  await page.getByRole("checkbox",{name:"Show archived"}).check();await expect.poll(()=>f.control.listQueries.at(-1)?.archived).toBe(true);
  release();await expect(page.getByRole("button",{name:"Restore Original idea",exact:true})).toBeVisible();await expect(box).toHaveCount(0);
  f.control.beforeUpdate=undefined;await page.getByRole("button",{name:"Restore Original idea",exact:true}).click();
  await page.getByRole("checkbox",{name:"Show archived"}).uncheck();await page.getByRole("button",{name:/^Original idea/}).click();
  await expect(box).toHaveValue("Keep the archived draft");expect(f.calls).toHaveLength(0);
 }finally{release();}
});
test("a rate-limited optional identity endpoint does not block an authenticated chat",async({page})=>{
 const f=await fixture(page);await page.goto(origin+"/?identity-outage=1");
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await box.fill("Explain the hook without building");await box.press("Enter");
 await expect(page.getByText("Reply for Explain the hook without building",{exact:true})).toBeVisible();expect(f.calls).toHaveLength(1);
 await page.reload();await expect(page.getByText("Reply for Explain the hook without building",{exact:true})).toHaveCount(1);expect(f.calls).toHaveLength(1);
});
test("initial chat reads wait for the wallet session to finish restoring",async({page})=>{
 const f=await fixture(page);await page.goto(origin+"/?session-loading=1");
 await expect(page.getByRole("status").filter({hasText:"Checking your wallet connection"})).toBeVisible();expect(f.chats.size).toBe(0);expect(f.calls).toHaveLength(0);
 await page.getByRole("button",{name:"Restore sample session",exact:true}).click();
 await expect(page.getByRole("textbox",{name:"Describe your coin or ask a question"})).toBeEditable();expect(f.chats.size).toBe(1);expect(f.calls).toHaveLength(0);
});
test("another authenticated owner using the same wallet cannot inherit a private browser draft",async({page})=>{
 const alice=await fixture(page,"a".repeat(64));await page.goto(origin);
 const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await box.fill("Alice private unsent design");
 await expect.poll(()=>[...alice.studios.values()].some(studio=>studio.state.input==="Alice private unsent design")).toBe(true);
 // A different verified server principal has its own empty storage but the
 // same linked wallet and legacy chat id. Browser storage is unchanged.
 const bob=await fixture(page,"b".repeat(64));await page.reload();
 await expect(box).toBeEditable();await expect(box).toHaveValue("");
 await expect(page.getByText("Alice private unsent design",{exact:true})).toHaveCount(0);
 expect(bob.calls).toHaveLength(0);expect(alice.calls).toHaveLength(0);
});

test("changing principal without changing the wallet immediately remounts the private workspace",async({page})=>{
 const f=await fixture(page);await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});
 await expect(box).toBeEditable();await box.fill("Private to Alice only");
 await expect.poll(()=>[...f.studios.values()].some(s=>s.state.input==="Private to Alice only")).toBe(true);
 await page.getByRole("button",{name:"Switch sample identity",exact:true}).click();await expect(box).toHaveValue("");await box.fill("Private to Bob only");
 await expect.poll(()=>[...f.studios.values()].some(s=>s.state.input==="Private to Bob only")).toBe(true);
 await page.getByRole("button",{name:"Switch sample identity",exact:true}).click();await expect(box).toHaveValue("Private to Alice only");
 expect(f.calls).toHaveLength(0);
});
async function seedLegacy(page:Page,value:unknown){
 return page.evaluate(async value=>{
  const account="0x"+"a".repeat(40),prefix="programmable.custom-ai.studio.";
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open("programmable-custom-ai-v1",1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  await new Promise<void>((resolve,reject)=>{const tx=db.transaction("drafts","readwrite"),store=tx.objectStore("drafts");
   store.put(JSON.stringify(value),prefix+"v1:"+account);store.delete(prefix+"v2:"+"a".repeat(64)+":"+account);
   tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);
  });db.close();
 },value);
}
test("an older local copy migrates only after its saved job is returned in the owned studio",async({page})=>{
 const f=await fixture(page);await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 const account="0x"+"a".repeat(40),job="owned-old-request-00001",state:StudioState={settings:EMPTY_COIN_SETUP,messages:[],contextId:job};
 f.studios.set("alice:"+account+":"+LEGACY_CONVERSATION,{revision:1,state});
 await seedLegacy(page,{version:1,...state,input:"Earlier owned unsent change",syncBase:{revision:1,snapshot:studioSnapshot(state)}});
 await page.reload();await expect(box).toHaveValue("Earlier owned unsent change");
 expect(f.calls).toHaveLength(0);await expect(page.getByText("Choose which draft to keep.",{exact:false})).toHaveCount(0);
});
test("an older local-only copy remains stored without being adopted by a newly signed-in principal",async({page})=>{
 const f=await fixture(page);await page.goto(origin);const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});await expect(box).toBeEditable();
 await seedLegacy(page,{version:1,settings:EMPTY_COIN_SETUP,messages:[],input:"Unattributed older private input"});
 await page.reload();await expect(box).toHaveValue("");expect(f.calls).toHaveLength(0);
 const retained=await page.evaluate(async()=>{
  const db=await new Promise<IDBDatabase>(resolve=>{const r=indexedDB.open("programmable-custom-ai-v1",1);r.onsuccess=()=>resolve(r.result);});
  const raw=await new Promise<unknown>(resolve=>{const r=db.transaction("drafts").objectStore("drafts").get("programmable.custom-ai.studio.v1:0x"+"a".repeat(40));r.onsuccess=()=>resolve(r.result);});db.close();return raw;
 });expect(JSON.parse(retained as string).input).toBe("Unattributed older private input");
});

async function openChatLibrary(page:import("@playwright/test").Page){const toggle=page.getByRole("button",{name:"Chats",exact:true});if(await toggle.getAttribute("aria-expanded")!=="true")await toggle.click();}

for (const reducedMotion of ["no-preference", "reduce"] as const) test(`menus preserve focus and unsent input with ${reducedMotion} motion`, async ({page}) => {
  const f = await fixture(page);
  await page.emulateMedia({reducedMotion});
  await page.setViewportSize({width: reducedMotion === "reduce" ? 360 : 1440, height: 900});
  await page.goto(origin);
  const chats = page.getByRole("button", {name:"Chats", exact:true});
  await chats.click();
  const panel = page.getByRole("region", {name:"Your saved chats"});
  await expect(panel).toBeVisible();
  await page.getByRole("button", {name:"Close chat list"}).click();
  await expect(chats).toBeFocused();
  await expect(page.locator("#custom-ai-chats")).toHaveAttribute("inert", "");
  await expect(panel).not.toBeVisible();
  const attach = page.getByRole("button", {name:"Attach image", exact:true});
  await attach.click();
  await page.getByRole("textbox", {name:"Or use an image link"}).fill("https://example.org/coin.png");
  await page.keyboard.press("Escape");
  await expect(attach).toBeFocused();
  await expect(page.locator("#custom-ai-image-options")).toHaveAttribute("inert", "");
  await attach.click();
  await expect(page.getByRole("textbox", {name:"Or use an image link"})).toHaveValue("https://example.org/coin.png");
  await page.keyboard.press("Escape");
  expect(f.calls).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

 test("the canonical product plan survives reload without replacing the user's unsent message", async ({page}) => {
  const f = await fixture(page), intent = generalFixture().intent;
  const productBlueprint = createProductBlueprint({
    components: [{id:"counter",kind:"adapter",name:"Counter contract",purpose:"Keep and expose the counter",requirementIds:["counter"],dependsOn:[]},
      {id:"counter-page",kind:"interface",name:"Counter page",purpose:"Show the public counter value",requirementIds:["counter"],dependsOn:["counter"]}],
    assets:[],flows:[],services:[],interfaceActions:[{id:"inspect",target:"counter",kind:"inspect",requirementIds:["counter"]}],
  }, intent, 8453);
  f.control.respond = () => ({reply:"Your product plan is saved.",change:"applied",intent,productBlueprint,setupPatch:{chainId:8453}});
  await page.goto(origin);
  const box=page.getByRole("textbox",{name:"Describe your coin or ask a question"});
  await box.fill("Plan a counter with a small page, without building yet.");await box.press("Enter");
  const summary=page.locator("summary").filter({hasText:"How it works"});await expect(summary).toBeVisible();
  await summary.click();await expect(page.getByText("Counter page",{exact:true})).toBeVisible();
  await box.fill("Keep this next idea unsent");
  await expect.poll(()=>[...f.studios.values()].some(studio=>studio.state.input==="Keep this next idea unsent")).toBe(true);
  await page.reload();await expect(box).toHaveValue("Keep this next idea unsent");
  await summary.click();await expect(page.getByText("Counter page",{exact:true})).toBeVisible();
  expect(f.calls).toHaveLength(1);
  await page.setViewportSize({width:360,height:900});
  await page.getByRole("button",{name:"Coin preview and details",exact:true}).click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 });
