"use strict";

const create = (tag, text) => {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  return item;
};
const on = (id, action, event = "click") => node(id).addEventListener(event, action);
function option(select, value, label) {
  select.add(new Option(label, value));
}
function view() {
  const views = ["review", "history", "editor", "connections"];
  const hash = location.hash.slice(1);
  const page = views.includes(hash) ? hash : "review";
  for (const key of views) node(key).hidden = key !== page;
  for (const link of node("views").children) {
    if (link.hash === "#" + page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (page === "history") refresh();
  if (hash === "report") node("report").focus();
  else window.scrollTo(0, 0);
}
window.addEventListener("hashchange", view);

function addService(name = "", checks = []) {
  const row = create("div");
  row.className = "service-row";
  for (const [caption, value] of [["Service", name], ["Required checks · comma separated", checks.join(", ")]]) {
    const label = create("label", caption);
    const input = create("input");
    input.value = value;
    label.append(input);
    row.append(label);
  }
  const remove = create("button", "Remove");
  remove.onclick = () => { row.remove(); invalidate(); };
  row.append(remove);
  node("services").append(row);
  return row;
}
function invalidate() {
  set("policy-status", "");
  if (node("use-editor").checked && node("mode").value === "evidence") promptForFile();
}
function loadEditor(policy) {
  validatePolicy(policy);
  node("revision").value = policy.version;
  node("services").replaceChildren();
  for (const [name, checks] of Object.entries(policy.services)) addService(name, checks);
  for (const key of ["minimum","max_drop"]) node(key).value = policy.coverage?.[key] ?? "";
  invalidate();
}
function editorPolicy() {
  const services = Object.create(null);
  for (const row of node("services").children) {
    const [name, list] = [...row.querySelectorAll("input")].map(input => input.value.trim());
    if (Object.hasOwn(services, name)) throw Error("Service names must be unique.");
    services[name] = list.split(",").map(c => c.trim());
  }
  const policy = {version:node("revision").value.trim(), services};
  const coverage = {};
  for (const key of ["minimum","max_drop"]) {
    if (!node(key).validity.valid) throw Error("Enter a percentage from 0 to 100.");
    if (node(key).value !== "") coverage[key] = node(key).valueAsNumber;
  }
  if (Object.keys(coverage).length) policy.coverage = coverage;
  validatePolicy(policy);
  if (new Blob([JSON.stringify(policy,null,2)]).size >= 65536) throw Error("Policy exceeds 64 KiB.");
  return policy;
}
on("services", invalidate, "input");
for (const id of ["revision","minimum","max_drop"]) on(id, invalidate, "input");
on("add-service", () => { invalidate(); addService().querySelector("input").focus(); });
on("defaults", () => loadEditor(config.policy));
on("import-policy", async () => {
  try { loadEditor(await readFile(node("import-policy").files[0], "policy")); }
  catch (e) { set("policy-status", e.message); }
  node("import-policy").value = "";
}, "change");
on("use-editor", () => {
  node("rules").disabled = node("use-editor").checked;
  set("editor-note", node("use-editor").checked ? "Using the current editor settings." : "");
  promptForFile();
}, "change");
for (const id of ["apply","export-policy"]) on(id, () => {
  try {
    const policy = editorPolicy();
    set("policy-status", "Validated policy " + policy.version);
    if (id === "export-policy") return json("policy.json", policy);
    if (node("mode").value !== "evidence") {
      node("mode").value = "evidence";
      node("mode").dispatchEvent(new Event("change"));
    }
    node("use-editor").checked = true;
    node("use-editor").dispatchEvent(new Event("change"));
    location.hash = "review";
  } catch (e) { set("policy-status", e.message); }
});

const storageKey = "release-lane.reviews.v1";
let records = [], visible = [];
function normalize(report) {
  validate(report);
  const stamp = report.reviewed_at || new Date().toISOString();
  if (typeof stamp !== "string" || !Number.isFinite(Date.parse(stamp))) throw Error("Invalid review date.");
  return {...report, reviewed_at: new Date(stamp).toISOString(), synthetic: report.synthetic === true};
}
function storeHistory() {
  try {
    if (node("persist").checked) localStorage.setItem(storageKey, JSON.stringify(records));
    else localStorage.removeItem(storageKey);
    return "";
  } catch {
    return "Browser storage unavailable. Changes only apply to this tab.";
  }
}
function appendReports(incoming) {
  const updated = [...records];
  for (const report of incoming.map(normalize)) {
    if (!updated.some(r => JSON.stringify(r) === JSON.stringify(report))) updated.push(report);
  }
  if (updated.length > 200) throw Error("Limit of 200 saved reviews. Remove older entries first.");
  records = updated.sort((a,b) => b.reviewed_at.localeCompare(a.reviewed_at));
  return storeHistory();
}
on("demo-history", () => {
  try {
    const warning = appendReports(config.history);
    node("scope").value = "demo";
    node("service-filter").value = "";
    refresh();
    set("history-status",warning || "Showing synthetic reviews. Switch Source to see other reports.");
  } catch (error) { set("history-status",error.message); }
});
on("save", () => {
  if (!active) return;
  try {
    const warning = appendReports([snapshot()]);
    set("saved", warning || "Saved to history" + (node("persist").checked ? " on this device." : " for this tab."));
  } catch (e) { set("saved", e.message); }
});
on("persist", () => set("history-status", storeHistory()), "change");
on("clear-history", () => {
  if (!records.length || !confirm("Remove all saved reviews from this workspace?")) return;
  records = [];
  set("history-status", storeHistory());
  refresh();
});
on("import-reports", async () => {
  try {
    const files = [...node("import-reports").files];
    if (files.length > 200) throw Error("Choose at most 200 reports.");
    const reports = await Promise.all(files.map(file => readFile(file, "report")));
    set("history-status", appendReports(reports) || "Reports loaded.");
    refresh();
  } catch (e) { set("history-status", e.message); }
  node("import-reports").value = "";
}, "change");

function line(parent, name, detail) {
  const row = create("div");
  row.className = "stat-line";
  row.append(create("span",name), create("strong",detail));
  parent.append(row);
  return row;
}
const pct = n => n.toFixed(1) + "%";
const stamp = r => new Date(r.reviewed_at).toLocaleString();
const describe = r => [r.service, shortId(r.commit), stamp(r), r.decision, r.synthetic ? "sample" : ""].filter(Boolean).join(" · ");

function refresh() {
  const filter = node("service-filter"), previous = filter.value;
  filter.replaceChildren();
  option(filter,"","All services");
  for (const service of new Set(records.map(r => r.service))) option(filter,service,service);
  filter.value = previous;
  const scope = node("scope").value;
  visible = records.filter(r => (!filter.value || filter.value === r.service) &&
    (scope === "all" || r.synthetic === (scope === "demo")));
  const count = visible.length;
  const stats = node("stats");
  stats.replaceChildren();
  node("history-data").hidden = !count;
  if (!count) {
    stats.append(create("p", records.length ? "No matching reviews." : "Save a review or import CLI reports to start comparing releases."));
    return;
  }
  const blocked = visible.filter(r => r.decision === "blocked").length;
  const covered = visible.filter(r => r.coverage);
  const failures = new Map();
  for (const report of visible) for (const c of report.checks) {
    if (!c.passed) failures.set(c.code, (failures.get(c.code) || 0) + 1);
  }
  for (const [title, value] of [["Reviews",count],["Ready rate",pct(100*(count-blocked)/count)],
    ["Blocked",blocked],["Latest coverage",covered.length ? pct(covered[0].coverage.percent) : "—"]]) {
    const stat = create("div");
    stat.append(create("span",title),create("strong",value));
    stats.append(stat);
  }
  const failed = node("failures");
  failed.replaceChildren();
  if (!failures.size) failed.append(create("p","No blockers."));
  for (const [code, n] of [...failures].sort((a,b) => b[1]-a[1])) {
    const row = line(failed,code,n+" / "+count);
    const bar = create("progress");
    bar.max = count; bar.value = n; bar.setAttribute("aria-label",code);
    row.append(bar);
  }
  const trend = node("trend");
  trend.replaceChildren();
  if (!covered.length) trend.append(create("p","No coverage data recorded."));
  for (const r of covered.slice(0,10)) {
    const row = line(trend,r.service+" · "+shortId(r.commit),pct(r.coverage.percent));
    const bar = create("progress");
    bar.max = 100; bar.value = r.coverage.percent; bar.setAttribute("aria-label",describe(r));
    row.append(bar);
  }
  node("log").replaceChildren();
  node("after").replaceChildren();
  visible.forEach((r,i) => {
    option(node("after"),i,describe(r));
    const row = line(node("log"),describe(r),r.policy_version);
    const open = create("button","Inspect");
    open.onclick = () => {
      node("mode").value = "report";
      node("mode").dispatchEvent(new Event("change"));
      render(r, (r.synthetic ? "Saved sample" : "Saved review") + " · " + stamp(r));
      location.hash = "review";
    };
    const remove = create("button","Remove");
    remove.onclick = () => {
      records = records.filter(v => v !== r);
      set("history-status",storeHistory());
      refresh();
    };
    row.append(open,remove);
  });
  chooseBaseline();
}
function chooseBaseline() {
  const candidate = visible[node("after").value];
  node("before").replaceChildren();
  visible.forEach((r,i) => {
    if (r !== candidate && r.service === candidate.service && r.synthetic === candidate.synthetic)
      option(node("before"),i,describe(r));
  });
  compare();
}
function compare() {
  const a = visible[node("before").value], b = visible[node("after").value], diff = node("diff");
  diff.replaceChildren();
  if (!a || !b) {
    diff.append(create("p","Save another review for this service and source type to compare."));
    return;
  }
  line(diff,"Decision",a.decision+" → "+b.decision);
  line(diff,"Policy",a.policy_version+" → "+b.policy_version);
  for (const key of ["commit", "artifact"]) {
    const label = key === "commit" ? "Commit" : "Artifact";
    const row = line(diff, label, a[key] === b[key] ? "Unchanged" : "Changed");
    if (a[key] !== b[key]) row.after(comparison(a[key], b[key], "Baseline", "Candidate"));
  }
  if (a.coverage && b.coverage) line(diff,"Coverage change",(b.coverage.percent-a.coverage.percent).toFixed(2)+" pp");
  const map = r => new Map(r.checks.map(c => [c.code,c]));
  const left = map(a), right = map(b);
  let changes = 0;
  for (const code of new Set([...left.keys(),...right.keys()])) {
    const x = left.get(code), y = right.get(code);
    const change = !x ? "Added" : !y ? "Removed" : x.passed !== y.passed ?
      (y.passed ? "Fixed" : "Regression") : x.next_step !== y.next_step ? "Cause changed" : "";
    if (change) { line(diff,code,change); changes++; }
  }
  if (!changes) line(diff,"Checks","No changes");
}
on("after",chooseBaseline,"change");
on("before",compare,"change");
on("scope",refresh,"change");
on("service-filter",refresh,"change");
try {
  const saved = localStorage.getItem(storageKey);
  if (saved) {
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed) || parsed.length > 200) throw Error();
    records = parsed.map(normalize);
    node("persist").checked = true;
  }
} catch { set("history-status","Saved reviews unavailable. You can still use this tab."); }

for (const [title,desc,cmd] of [
  ["GitHub Actions","Use authenticated gh. A successful run must match the candidate commit. Replace ci.yml and test with your workflow and required job.","--github OWNER/REPO --workflow ci.yml --require-job test"],
  ["Kubernetes","Read one deployment with kubectl. Add --verify-live only after rollout to require available replicas and a matching digest.","--context CONTEXT --namespace default --deployment NAME --container NAME"],
  ["Coverage","Supply coverage.py JSON or Istanbul summaries from the same scope. Set thresholds in the policy editor.","--policy policy.json --coverage current.json --baseline previous.json"],
  ["Slack & Discord","Preview on stderr. For delivery configure SLACK_WEBHOOK_URL or DISCORD_WEBHOOK_URL in your runner and explicitly add --send.","--notify slack --notify discord"]
]) {
  node("commands").append(create("h2",title),create("p",desc),
    create("pre","python release_lane.py --input evidence.json "+cmd+" --history reviews"));
}
loadEditor(config.policy);
view();
