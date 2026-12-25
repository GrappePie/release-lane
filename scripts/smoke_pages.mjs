import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
class Element {
  constructor() {
    this.events = {}; this.children = []; this.value = ""; this.selectedIndex = 0;
    this.classList = {toggle() {}};
  }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  addEventListener(event, fn) { this.events[event] = fn; }
}
const elements = Object.fromEntries(
  ["fixture","file","error","origin","service","decision","policy","commit","artifact","checks","source"]
    .map(id => [id, new Element()]));
const document = {
  getElementById: id => elements[id],
  createElement: () => new Element()
};
const context = vm.createContext({document, window: {}});
for (const source of ["reports.js", "app.js"]) {
  vm.runInContext(fs.readFileSync(new URL("../site-dist/" + source, import.meta.url), "utf8"), context);
}
assert.equal(elements.decision.textContent, "Ready");
elements.fixture.value = "billing-blocked";
elements.fixture.events.change();
assert.equal(elements.decision.textContent, "Blocked");
const fixes = elements.checks.children.flatMap(li => li.children).map(el => el.textContent);
assert.ok(fixes.some(t => t?.includes("rollback")));
const local = {...context.window.RELEASE_LANE_REPORTS["catalog-ready"],
  service: "<img src=x onerror=alert(1)>", policy_version: "longer-policy-version-for-ci"};
elements.file.files = [{size: 2048, text: async () => JSON.stringify(local)}];
await elements.file.events.change();
assert.equal(elements.service.textContent, local.service);
assert.match(elements.origin.textContent, /Local import/);
assert.equal(elements.fixture.selectedIndex, -1);
elements.file.files = [{size: 12, text: async () => "{bad"}];
await elements.file.events.change();
assert.match(elements.error.textContent, /parse/);
elements.fixture.value = "catalog-ready";
elements.fixture.events.change();
assert.equal(elements.error.textContent, "");
assert.equal(elements.service.textContent, "catalog-api");
console.log("Pages demo smoke passed (sample selection, local import, literal text, invalid input)");
