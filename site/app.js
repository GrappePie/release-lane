"use strict";
const node = id => document.getElementById(id);
const keys = Object.keys(window.RELEASE_LANE_REPORTS);
for (const k of keys) {
  const opt = document.createElement("option");
  opt.value = k;
  opt.textContent = k === "catalog-ready" ? "Catalog API" : "Billing worker";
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
  if (new Set(report.checks.map(c => c.code)).size !== report.checks.length) {
    throw Error("Duplicate check code in CLI report.");
  }
  if ((report.decision === "ready") !== report.checks.every(c => c.passed)) {
    throw new Error("The decision and checks disagree.");
  }
  if (report.github && (!record(report.github) || !Array.isArray(report.github.jobs) ||
      !report.github.jobs.every(j => record(j) && valid(j.name, 1024)))) throw Error("Invalid Actions details.");
  if (report.kubernetes && !record(report.kubernetes)) throw Error("Invalid deployment details.");
  if (report.coverage && (!percentage(report.coverage.percent) ||
      (report.coverage.baseline != null && !percentage(report.coverage.baseline)))) throw Error("Invalid coverage.");
  return report;
}
function render(raw, origin) {
  const r = validate(raw);
  active = {...r, reviewed_at: r.reviewed_at || new Date().toISOString()};
  if (r.synthetic) origin = "Synthetic · " + origin;
  set("saved", "");
  const notes = [];
  if (r.coverage) {
    const {percent, baseline, limits} = r.coverage;
    notes.push("Line coverage " + percent.toFixed(2) + "%" +
      (baseline == null ? "" : " · " + (percent - baseline).toFixed(2) + " pp vs baseline") +
      (percentage(limits?.minimum) ? " · minimum " + limits.minimum + "%" : "") +
      (percentage(limits?.max_drop) ? " · allowed drop " + limits.max_drop + " pp" : ""));
  }
  if (r.github) {
    const g = r.github;
    notes.push("Actions · " + g.repo + " · " + g.workflow + " #" + g.run + " · " + g.conclusion);
    if (Array.isArray(g.jobs)) notes.push(g.jobs.map(j => j.name + " · " + j.result).join(" / "));
  }
  if (r.kubernetes) {
    const k = r.kubernetes;
    notes.push("Kubernetes · " + k.namespace + "/" + k.deployment + " · " + k.state +
      " · " + k.available + "/" + k.desired + " available · " + (k.matches ? "digest matches" : "digest unconfirmed"));
  }
  node("observations").hidden = !notes.length;
  set("observations", notes.join("\n"));
  node("empty").hidden = true;
  node("report").hidden = false;
  set("origin", origin);
  set("service", r.service);
  node("decision").classList.toggle("bad", r.decision === "blocked");
  set("decision", r.decision === "ready" ? "Ready" : "Blocked");
  set("policy", r.policy_version);
  node("commit").replaceChildren(identifier(r.commit, "candidate commit"));
  node("artifact").replaceChildren(identifier(r.artifact, "artifact digest"));
  drawChecks();
}

function drawChecks() {
  const failed = active.checks.filter(c => !c.passed);
  const total = active.checks.length;
  const only = node("only");
  only.disabled = !failed.length;
  if (!failed.length) blockers = false;
  only.setAttribute("aria-pressed", String(blockers));
  set("counts", (total - failed.length) + " of " + total + " passed · " + failed.length + " blocked");
  const items = (blockers ? failed : active.checks).map(c => {
    const li = document.createElement("li");
    const head = document.createElement("div"); head.className = "check-head";
    const label = document.createElement("code"); label.textContent = c.code;
    const tag = document.createElement("span"); tag.className = c.passed ? "tag" : "tag bad";
    tag.textContent = c.passed ? "Pass" : "Fail";
    head.append(label, tag); li.append(head);
    const observed = c.code === "actions.commit" ? active.github?.commit : c.observed_commit;
    if (!c.passed && isCommit(observed) && observed !== active.commit) {
      li.append(comparison(observed, active.commit, "Evidence", "Candidate", true));
    }
    if (c.next_step) {
      const fix = document.createElement("p"); fix.textContent = c.next_step; li.append(fix);
    }
    return li;
  });
  node("checks").replaceChildren(...items);
}
let run = 0, active = null, blockers = false;
const config = window.LANE_CONFIG;
function clearReview(message) {
  run++;
  active = null;
  blockers = false;
  set("error", "");
  node("report").hidden = true;
  node("empty").hidden = false;
  set("empty", message);
}
function sample() {
  const data = JSON.parse(JSON.stringify(config.fixtures[node("fixture").value]));
  const other = keys.find(key => config.fixtures[key].commit !== data.commit);
  data.checks[1].commit = node("match").checked ? data.commit : config.fixtures[other].commit;
  data.rollout.canary_percent = Number(node("traffic").value);
  data.rollback.rehearsed = node("rehearsed").checked;
  set("percent", data.rollout.canary_percent + "%");
  render(evaluate(data, config.policy), "Synthetic report · live preview");
}
function showFixture() {
  const id = node("fixture").value;
  const data = config.fixtures[id];
  clearReview("");
  node("file").value = "";
  node("match").checked = data.checks[1].commit === data.commit;
  node("traffic").value = data.rollout.canary_percent;
  node("rehearsed").checked = data.rollback.rehearsed;
  set("percent", data.rollout.canary_percent + "%");
  render(window.RELEASE_LANE_REPORTS[id], "Synthetic report");
}
function promptForFile() {
  clearReview(node("mode").value === "report" ?
    "Choose a CLI report to inspect its recorded decision." :
    "Choose an evidence file and select Evaluate evidence. To try your own rules, edit a copy of the default policy and load it alongside the evidence.");
}
node("mode").addEventListener("change", () => {
  const mode = node("mode").value;
  for (const key of ["sample", "evidence", "report"]) node(key+"-panel").hidden = key !== mode;
  for (const key of ["file","evidence-file","rules"]) node(key).value = "";
  if (mode === "sample") showFixture();
  else promptForFile();
});
node("fixture").addEventListener("change", showFixture);
node("reset").addEventListener("click", showFixture);
node("only").addEventListener("click", () => { blockers = !blockers; drawChecks(); });
for (const id of ["match","traffic","rehearsed"]) node(id).addEventListener("input", sample);
for (const id of ["evidence-file","rules"]) node(id).addEventListener("change", promptForFile);

async function readFile(file, label) {
  if (!file) throw Error("Choose a file for " + label + ".");
  if (file.size > 65536) throw Error(label + " exceeds 64 KiB.");
  try {
    return readJSON(await file.text());
  } catch (error) {
    throw Error(label + " · " + (error instanceof SyntaxError ? "Could not parse that JSON file." : error.message));
  }
}
async function reviewFiles(importReport) {
  clearReview("Reading local files…");
  const current = run;
  try {
    let result;
    if (importReport) result = await readFile(node("file").files[0], "report");
    else {
      const rules = node("rules").files[0];
      const data = await readFile(node("evidence-file").files[0], "evidence");
      const policy = node("use-editor").checked ? editorPolicy() :
        rules ? await readFile(rules, "policy") : config.policy;
      result = evaluate(data, policy);
      if (data.synthetic === true) result.synthetic = true;
    }
    if (run !== current) return;
    render(result, importReport ? "Local import · not authenticated" : "Local evidence · evaluated in this tab");
  } catch (error) {
    if (run !== current) return;
    set("error", error.message);
    set("empty", "No decision. Correct the input and try again.");
  }
}
node("file").addEventListener("change", () => reviewFiles(true));
node("evaluate").addEventListener("click", () => reviewFiles(false));

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], {type}));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function snapshot() {
  return {...active, origin: node("origin").textContent,
    synthetic: Boolean(active.synthetic || node("mode").value === "sample"),
    reviewed_at: active.reviewed_at || new Date().toISOString()};
}
const json = (name, data) => download(name, JSON.stringify(data, null, 2) + "\n", "application/json");
node("template").addEventListener("click", () => json("billing-worker.json", {...config.fixtures["billing-blocked"], synthetic:true}));
node("template-policy").addEventListener("click", () => json("policy.json", config.policy));
node("json").addEventListener("click", () => {
  if (!active) return;
  const report = snapshot();
  if (new Blob([JSON.stringify(report)]).size > 65536) {
    set("error", "Export exceeds 64 KiB.");
    return;
  }
  download("release-report.json", JSON.stringify(report), "application/json");
});
node("markdown").addEventListener("click", () => {
  if (!active) return;
  // Keep imported text inside an indented code block, even across line breaks.
  const lines = [node("origin").textContent, "Policy " + active.policy_version,
    active.service, active.commit, active.artifact, node("observations").textContent, "",
    ...active.checks.map(c => (c.passed ? "PASS " : "FAIL ") + c.code + (c.next_step ? " — " + c.next_step : ""))];
  const body = lines.join("\n").split(/\r\n?|\n/).map(line => "    " + line).join("\n");
  download("release-review.md", "# Release Lane · " + active.decision + "\n\n" + body +
    "\n\nConsistency review only. Does not authorize deployment.\n", "text/markdown");
});
const repository = window.RELEASE_LANE_REPOSITORY;
if (typeof repository === "string" &&
    /^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(repository)) {
  node("source").href = "https://github.com/" + repository;
  node("source").hidden = false;
}
node("fixture").value = "catalog-ready";
showFixture();

function shortId(value) {
  return value.startsWith("sha256:") ? value.slice(0, 13) + "…" + value.slice(-4) : value.slice(0, 7);
}

function identifier(value, label, full = false) {
  const group = document.createElement("span");
  group.className = "identifier";
  const text = document.createElement("code");
  text.textContent = full ? value : shortId(value);
  text.title = value;
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "copy-id";
  copy.textContent = "Copy";
  copy.title = "Copy full " + label;
  copy.setAttribute("aria-label", copy.title);
  const feedback = document.createElement("span");
  feedback.className = "copy-feedback";
  feedback.setAttribute("role", "status");
  let timer;
  copy.addEventListener("click", async () => {
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(value);
      copy.textContent = "Copied";
      feedback.textContent = "Copied full " + label;
      timer = setTimeout(() => { copy.textContent = "Copy"; feedback.textContent = ""; }, 1800);
    } catch {
      text.textContent = value;
      const selection = window.getSelection();
      selection.selectAllChildren(text);
      feedback.textContent = "Copy unavailable. Use your device’s copy command.";
      feedback.className = "manual-copy";
    }
  });
  group.append(text, copy, feedback);
  return group;
}

function comparison(before, after, left, right, mismatch = false) {
  const panel = document.createElement("div");
  panel.className = mismatch ? "comparison mismatch" : "comparison";
  // Never make different IDs look identical when prefixes collide.
  const full = shortId(before) === shortId(after);
  for (const [name, value] of [[left, before], [right, after]]) {
    const side = document.createElement("div");
    const title = document.createElement("small");
    title.textContent = name;
    side.append(title, identifier(value, name.toLowerCase() +
      (isCommit(value) ? " commit" : " digest"), full));
    panel.append(side);
  }
  return panel;
}
