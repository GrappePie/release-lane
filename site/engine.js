"use strict";
// JSON.parse validates syntax but silently replaces duplicate properties.
// Scan the original tokens as well, including escaped property names.
function readJSON(text) {
  const data = JSON.parse(text);
  const objects = [];
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}:]|[^\s{}":,\[\]]+/g) || [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === "{") objects.push(new Set());
    if (token === "}") objects.pop();
    if (tokens[i+1] !== ":") continue;
    const key = JSON.parse(token);
    const keys = objects[objects.length-1];
    if (keys.has(key)) throw Error("Duplicate JSON key. Supply each field once.");
    keys.add(key);
    // Python distinguishes JSON integers from decimal and exponent literals.
    if (key === "canary_percent" && /^-?\d/.test(tokens[i+2]) && /[.eE]/.test(tokens[i+2])) {
      throw Error("Write canary_percent as a whole number, without a decimal or exponent.");
    }
  }
  return data;
}

const record = x => x !== null && typeof x === "object" && !Array.isArray(x);
const isCommit = x => typeof x === "string" && /^[0-9a-f]{40}$/.test(x);
const digest = x => typeof x === "string" && /^sha256:[a-f0-9]{64}$/.test(x);
function validatePolicy(policy) {
  const token = x => typeof x === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(x);
  if (!record(policy) || Object.keys(policy).some(k => !["version","services","coverage"].includes(k)) || !token(policy.version) ||
      !record(policy.services) || !Object.keys(policy.services).length ||
      Object.keys(policy.services).length > 100) throw Error("Expected a policy version and 1–100 services.");
  if ("coverage" in policy && (!record(policy.coverage) ||
      Object.entries(policy.coverage).some(([key, value]) =>
        !["minimum", "max_drop"].includes(key) || !percentage(value)))) {
    throw Error("Coverage limits must be percentages from 0 to 100.");
  }
  for (const [service, checks] of Object.entries(policy.services)) {
    if (!token(service) || !Array.isArray(checks) || !checks.length || checks.length > 32 ||
        !checks.every(token) || new Set(checks).size !== checks.length) {
      throw Error("Each service needs 1–32 distinct check names. Use letters, digits, dots, underscores or hyphens.");
    }
  }
}

function percentage(n) { return Number.isFinite(n) && n >= 0 && n <= 100; }

function evaluate(data, policy) {
  validatePolicy(policy);
  if (!record(data) || typeof data.service !== "string" ||
      !Object.hasOwn(policy.services, data.service)) throw Error("Unknown service. Load a policy that lists this service.");
  const {service, commit, artifact, checks, rollout, rollback} = data;
  if (typeof commit !== "string" || !/^[a-f0-9]{40}$/.test(commit) || !digest(artifact)) {
    throw Error("Expected a full lowercase commit SHA and a sha256 artifact digest.");
  }
  if (!Array.isArray(checks) || checks.length > 64 || !checks.every(record)) {
    throw Error("Expected an array of up to 64 test records.");
  }
  const results = [];
  function add(code, reason, evidence) {
    results.push({code, passed: !reason, reason: reason || null,
      next_step: reason ? window.LANE_CONFIG.guidance[reason] : null});
    if (reason === "commit" && isCommit(evidence?.commit)) {
      results[results.length - 1].observed_commit = evidence.commit;
    }
  }
  const mismatch = (row, missing) => !record(row) ? missing :
    ["service", "commit", "artifact"].find(key => row[key] !== data[key]);
  for (const kind of policy.services[service]) {
    const matches = checks.filter(c => c.name === kind);
    const reason = !matches.length ? "missing" : matches.length > 1 ? "duplicate" :
      mismatch(matches[0], "missing") || (matches[0].status !== "passed" && "failed");
    add("ci." + kind, reason, matches[0]);
  }
  const pct = rollout?.canary_percent;
  add("release.canary", mismatch(rollout, "plan") ||
    ((!Number.isInteger(pct) || pct < 1 || pct > 25) && "percent"), rollout);
  add("release.rollback", mismatch(rollback, "rollback") ||
    (!digest(rollback.previous_artifact) && "digest") ||
    (rollback.previous_artifact === artifact && "same") ||
    (rollback.rehearsed !== true && "rehearsal"), rollback);
  const metrics = {};
  const limits = policy.coverage || {};
  const coverage = data.coverage;
  if (Object.keys(limits).length || "coverage" in data) {
    const issue = mismatch(coverage, "coverage") || (!percentage(coverage.percent) && "coverage");
    if (issue || !Object.keys(limits).length) add("coverage.input", issue, coverage);
    const baseline = percentage(coverage?.baseline) ? coverage.baseline : null;
    if (!issue) metrics.coverage = {percent: coverage.percent, baseline, limits};
    if ("minimum" in limits) add("coverage.minimum", issue || (coverage.percent < limits.minimum && "low"));
    if ("max_drop" in limits) add("coverage.regression", issue || (baseline === null ? "baseline" :
      baseline - coverage.percent > limits.max_drop + 1e-9 && "drop"));
  }
  return {...metrics, service, commit, artifact, policy_version: policy.version,
    decision: results.every(c => c.passed) ? "ready" : "blocked", checks: results};
}
