"use strict";
const node = id => document.getElementById(id);
const keys = Object.keys(window.RELEASE_LANE_REPORTS);
for (const k of keys) {
  const opt = document.createElement("option");
  opt.value = k;
  opt.textContent = k === "catalog-ready" ? "Catalog API · Ready" : "Billing worker · Blocked";
  node("fixture").append(opt);
}
const set = (id, text) => { node(id).textContent = text; };
const valid = (s, n) => typeof s === "string" && s.length > 0 && s.length <= n;
function validate(report) {
  if (!report || !valid(report.service, 80) || !valid(report.policy_version, 63) ||
      !valid(report.commit, 40) || !/^[0-9a-f]{40}$/.test(report.commit) ||
      !valid(report.artifact, 71) || !/^sha256:[0-9a-f]{64}$/.test(report.artifact) ||
      !["ready", "blocked"].includes(report.decision) ||
      !Array.isArray(report.checks) || report.checks.length < 1 || report.checks.length > 64 ||
      !report.checks.every(c => c && valid(c.code, 80) && typeof c.passed === "boolean" &&
        (c.passed ? c.next_step === null : valid(c.next_step, 400)))) {
    throw new Error("Not a valid Release Lane CLI report.");
  }
  if ((report.decision === "ready") !== report.checks.every(c => c.passed)) {
    throw new Error("The decision and checks disagree.");
  }
  return report;
}
function render(raw, origin) {
  const r = validate(raw);
  set("origin", origin);
  set("service", r.service);
  node("decision").classList.toggle("bad", r.decision === "blocked");
  set("decision", r.decision === "ready" ? "Ready" : "Blocked");
  for (const [key, value] of [["policy", r.policy_version], ["commit", r.commit], ["artifact", r.artifact]]) set(key, value);
  const items = r.checks.map(c => {
    const li = document.createElement("li");
    const head = document.createElement("div"); head.className = "check-head";
    const label = document.createElement("code"); label.textContent = c.code;
    const tag = document.createElement("span"); tag.className = c.passed ? "tag" : "tag bad";
    tag.textContent = c.passed ? "Pass" : "Fail";
    head.append(label, tag); li.append(head);
    if (c.next_step) {
      const fix = document.createElement("p"); fix.textContent = c.next_step; li.append(fix);
    }
    return li;
  });
  node("checks").replaceChildren(...items);
}
let run = 0;
function showFixture() {
  run++;
  set("error", "");
  node("file").value = "";
  render(window.RELEASE_LANE_REPORTS[node("fixture").value], "Synthetic report");
}
node("fixture").addEventListener("change", showFixture);
node("file").addEventListener("change", async () => {
  const current = ++run;
  set("error", "");
  const file = node("file").files[0];
  if (!file) return;
  try {
    if (file.size > 64 * 1024) throw new Error("Report exceeds 64 KiB.");
    const raw = JSON.parse(await file.text());
    if (run === current) { render(raw, "Local import · not authenticated"); node("fixture").selectedIndex = -1; }
  } catch (err) {
    if (run === current) set("error", err instanceof SyntaxError ? "Could not parse that JSON file." : err.message);
  }
});
const repository = window.RELEASE_LANE_REPOSITORY;
if (typeof repository === "string" &&
    /^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(repository)) {
  node("source").href = "https://github.com/" + repository;
  node("source").hidden = false;
}
node("fixture").value = "catalog-ready";
showFixture();
