import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
class Element {
  constructor() {
    this.events = {}; this.children = []; this.value = ""; this.selectedIndex = 0;
    this.classList = {toggle() {}};
  }
  setAttribute(key, value) { this[key] = value; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  addEventListener(event, fn) { this.events[event] = fn; }
}
const html = fs.readFileSync(new URL("../site-dist/index.html", import.meta.url), "utf8");
const elements = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(m => [m[1], new Element()]));
const document = {
  getElementById: id => elements[id],
  createElement: () => new Element()
};
const context = vm.createContext({document, window: {}});
for (const source of ["reports.js", "engine.js", "app.js"]) {
  vm.runInContext(fs.readFileSync(new URL("../site-dist/" + source, import.meta.url), "utf8"), context);
}
assert.equal(elements.decision.textContent, "Ready");
elements.fixture.value = "billing-blocked";
elements.fixture.events.change();
assert.equal(elements.decision.textContent, "Blocked");
const fixes = elements.checks.children.flatMap(li => li.children).map(el => el.textContent);
assert.ok(fixes.some(t => t?.includes("rollback")));
const billing = context.window.RELEASE_LANE_REPORTS["billing-blocked"];
assert.equal(elements.commit.children[0].children[0].textContent, billing.commit.slice(0,7));
assert.equal(elements.artifact.children[0].children[0].textContent,
  billing.artifact.slice(0,13) + "…" + billing.artifact.slice(-4));
assert.equal(billing.checks[1].observed_commit, context.window.RELEASE_LANE_REPORTS["catalog-ready"].commit);
const mismatches = () => elements.checks.children.flatMap(li => li.children)
  .filter(child => child.className === "comparison mismatch");
assert.equal(mismatches().length, 1);
elements.match.checked = true;
elements.rehearsed.checked = true;
elements.match.events.input();
assert.equal(elements.decision.textContent, "Ready");
assert.equal(mismatches().length, 0);
elements.traffic.value = "26";
elements.traffic.events.input();
assert.equal(elements.decision.textContent, "Blocked");
elements.only.events.click();
assert.equal(elements.checks.children.length, 1);
elements.mode.value = "report";
elements.mode.events.change();
const local = {...context.window.RELEASE_LANE_REPORTS["catalog-ready"],
  service: "<img src=x onerror=alert(1)>", policy_version: "longer-policy-version-for-ci"};
elements.file.files = [{size: 2048, text: async () => JSON.stringify(local)}];
await elements.file.events.change();
assert.equal(elements.service.textContent, local.service);
assert.match(elements.origin.textContent, /Local import/);
assert.equal(elements.report.hidden, false);
elements.file.files = [{size: 12, text: async () => "{bad"}];
await elements.file.events.change();
assert.match(elements.error.textContent, /parse/);
assert.equal(elements.report.hidden, true);
elements.mode.value = "sample";
elements.mode.events.change();
elements.fixture.value = "catalog-ready";
elements.fixture.events.change();
assert.equal(elements.error.textContent, "");
assert.equal(elements.service.textContent, "catalog-api");
console.log("Pages demo smoke passed (sample selection, local import, literal text, invalid input)");
import {execFileSync} from "node:child_process";
const cases = JSON.parse(execFileSync("python", ["test_diagnostics.py"], {
  cwd: new URL("../", import.meta.url), encoding: "utf8"
}));
for (const [data, expected] of cases) {
  context.input = data;
  const actual = vm.runInContext("evaluate(input, window.LANE_CONFIG.policy)", context);
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
}
assert.throws(() => context.readJSON('{"key":1,"ke\\u0079":2}'), /Duplicate/);
assert.throws(() => context.readJSON('{"canary_percent":10.0}'), /whole number/);
assert.throws(() => context.evaluate(cases[0][0], {version:"x",services:{"catalog-api":[]}}));
assert.throws(() => context.evaluate(cases[0][0], {version:"x",services:{"catalog-api":["unit","unit"]}}));
console.log("Browser/CLI parity passed for", cases.length, "cases");

for (const expected of context.window.LANE_CONFIG.history) {
  const {service,commit,artifact,coverage,policy_version,checks}=expected;
  const identity={service,commit,artifact};
  const data={...identity,
    checks:["unit","integration"].map((name,i)=>({...identity,name,status:checks[i].passed?"passed":"failed"})),
    rollout:{...identity,canary_percent:10},
    rollback:{...identity,previous_artifact:"sha256:"+"e".repeat(64),rehearsed:true},
    coverage:{...identity,percent:coverage.percent,baseline:coverage.baseline}};
  const policy={services:{orders:["unit","integration"]},version:policy_version,coverage:coverage.limits};
  const actual=context.evaluate(data,policy);
  assert.equal(actual.decision,expected.decision);
  assert.deepEqual(JSON.parse(JSON.stringify(actual.checks)),JSON.parse(JSON.stringify(checks)));
  delete data.coverage;
  assert.equal(context.evaluate(data,policy).decision,"blocked");
}
console.log("Coverage and regression parity passed");
