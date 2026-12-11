const STORAGE_KEY = "migration-agent:jobId";

const $ = (id) => document.getElementById(id);

const els = {
  serverStatus: $("serverStatus"),
  serverStatusText: $("serverStatusText"),
  sourceUrl: $("sourceUrl"),
  destinationUrl: $("destinationUrl"),
  sourceSchema: $("sourceSchema"),
  destinationSchema: $("destinationSchema"),
  sourceError: $("sourceError"),
  destinationError: $("destinationError"),
  sourceStatus: $("sourceStatus"),
  destinationStatus: $("destinationStatus"),
  sameDbWarning: $("sameDbWarning"),
  checkBtn: $("checkBtn"),
  checkPanel: $("checkPanel"),
  checkError: $("checkError"),
  checkSummary: $("checkSummary"),
  matchBadge: $("matchBadge"),
  statTables: $("statTables"),
  statTablesNote: $("statTablesNote"),
  statColumns: $("statColumns"),
  statIndexes: $("statIndexes"),
  statRows: $("statRows"),
  blockingIssues: $("blockingIssues"),
  blockingCount: $("blockingCount"),
  warnings: $("warnings"),
  warningCount: $("warningCount"),
  tableCompare: $("tableCompare"),
  migrationControls: $("migrationControls"),
  truncateRow: $("truncateRow"),
  truncateToggle: $("truncateToggle"),
  batchSize: $("batchSize"),
  startBtn: $("startBtn"),
  staleNote: $("staleNote"),
  destNote: $("destNote"),
  migrationPanel: $("migrationPanel"),
  phaseLabel: $("phaseLabel"),
  progressPercent: $("progressPercent"),
  progressRows: $("progressRows"),
  progressElapsed: $("progressElapsed"),
  progressBar: $("progressBar"),
  progressFill: $("progressFill"),
  phaseSteps: $("phaseSteps"),
  tableProgress: $("tableProgress"),
  tableCount: $("tableCount"),
  logConsole: $("logConsole"),
  logCount: $("logCount"),
  resultBanner: $("resultBanner"),
  cancelBtn: $("cancelBtn"),
  confirmDialog: $("confirmDialog"),
  confirmTitle: $("confirmTitle"),
  confirmBody: $("confirmBody"),
  confirmOk: $("confirmOk"),
  toast: $("toast"),
};

const state = {
  check: null,
  checkStale: false,
  sameTarget: false,
  job: null,
  jobId: readStoredJob(),
  pollTimer: null,
  polling: false,
  busy: false,
};

const PHASE_STEPS = [
  ["connecting", "Connect"],
  ["introspecting", "Inspect"],
  ["comparing", "Compare"],
  ["preparing", "Prepare"],
  ["copying", "Copy"],
  ["verifying", "Verify"],
  ["sequences", "Sequences"],
  ["completed", "Done"],
];

const PHASE_INDEX = {
  connecting: 0,
  introspecting: 1,
  comparing: 2,
  preparing: 3,
  copying: 4,
  verifying: 5,
  sequences: 6,
  completed: 7,
  failed: 7,
  cancelled: 7,
};

const intFormatter = new Intl.NumberFormat("en-US");

function apiError(data, fallback) {
  const error = new Error((data && data.error) || fallback);
  error.detail = (data && data.detail) || "";
  return error;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function formatInt(value) {
  const number = Number(value);
  return intFormatter.format(Number.isFinite(number) ? Math.trunc(number) : 0);
}

function formatDuration(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return "0s";
  if (value < 1000) return `${Math.round(value)}ms`;
  if (value < 60000) return `${(value / 1000).toFixed(1)}s`;
  const minutes = Math.floor(value / 60000);
  const seconds = Math.round((value % 60000) / 1000);
  return `${minutes}m ${seconds}s`;
}

function formatTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString("en-GB", { hour12: false });
}

function readStoredJob() {
  try {
    return localStorage.getItem(STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function storeJob(id) {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* ignore */
  }
}

function clearStoredJob() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

function setServerStatus(status, text) {
  els.serverStatus.dataset.state = status;
  els.serverStatusText.textContent = text;
}

function setDbStatus(node, text, className) {
  node.textContent = text;
  node.className = `db-status${className ? ` ${className}` : ""}`;
}

function showToast(message, type = "info") {
  if (!message) return;
  els.toast.textContent = message;
  els.toast.className = `toast show ${type}`;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    els.toast.className = "toast";
  }, 4600);
}

function showStaleNote(show, message) {
  if (message) els.staleNote.textContent = message;
  els.staleNote.classList.toggle("hidden", !show);
}

function validateUrlInput(input, errorNode, showError) {
  const value = input.value.trim();
  if (!value) {
    if (errorNode) errorNode.textContent = "";
    input.removeAttribute("aria-invalid");
    return false;
  }

  let ok = true;
  let message = "";
  try {
    const url = new URL(value);
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
      ok = false;
      message = "URL must start with postgres:// or postgresql://";
    } else if (!url.username) {
      ok = false;
      message = "URL is missing a username";
    } else if (!url.pathname || url.pathname === "/") {
      ok = false;
      message = "URL is missing a database name";
    }
  } catch {
    ok = false;
    message = "Enter a valid connection URL";
  }

  if (ok) {
    if (errorNode) errorNode.textContent = "";
    input.removeAttribute("aria-invalid");
  } else if (showError) {
    if (errorNode) errorNode.textContent = message;
    input.setAttribute("aria-invalid", "true");
  }
  return ok;
}

function validateSchemaInput(input, showError) {
  const ok = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(input.value.trim());
  if (ok) {
    input.removeAttribute("aria-invalid");
  } else if (showError) {
    input.setAttribute("aria-invalid", "true");
  }
  return ok;
}

function schemaValue(input) {
  return input.value.trim() || "public";
}

function currentKey() {
  return JSON.stringify({
    sourceUrl: els.sourceUrl.value.trim(),
    destinationUrl: els.destinationUrl.value.trim(),
    sourceSchema: schemaValue(els.sourceSchema),
    destinationSchema: schemaValue(els.destinationSchema),
  });
}

function sameTarget() {
  try {
    const source = new URL(els.sourceUrl.value.trim());
    const destination = new URL(els.destinationUrl.value.trim());
    const sourcePort = source.port || "5432";
    const destinationPort = destination.port || "5432";
    return (
      source.hostname.toLowerCase() === destination.hostname.toLowerCase() &&
      sourcePort === destinationPort &&
      source.pathname === destination.pathname &&
      schemaValue(els.sourceSchema) === schemaValue(els.destinationSchema)
    );
  } catch {
    return false;
  }
}

function updateSameTarget() {
  state.sameTarget = sameTarget();
  els.sameDbWarning.classList.toggle("hidden", !state.sameTarget);
  updateStartButton();
}

function invalidateCheck(message) {
  if (!state.check) return;
  state.checkStale = true;
  showStaleNote(true, message);
  updateStartButton();
}

function updateCheckButton() {
  const urlsOk =
    validateUrlInput(els.sourceUrl, els.sourceError, false) &&
    validateUrlInput(els.destinationUrl, els.destinationError, false);
  const schemasOk =
    validateSchemaInput(els.sourceSchema, false) &&
    validateSchemaInput(els.destinationSchema, false);
  els.checkBtn.disabled = state.busy || !urlsOk || !schemasOk;
}

function updateDestNote() {
  const destRows = state.check?.summary?.rows?.destination ?? 0;
  const truncate = els.truncateToggle.checked;
  els.destNote.classList.remove("warn");
  if (destRows > 0) {
    els.destNote.textContent = truncate
      ? `Destination has ${formatInt(destRows)} rows. They will be truncated before the copy.`
      : `Destination has ${formatInt(destRows)} rows. Enable truncate to replace them.`;
    if (!truncate) els.destNote.classList.add("warn");
  } else {
    els.destNote.textContent = "Destination is empty. Truncate is not needed.";
  }
}

function updateStartButton() {
  const destRows = state.check?.summary?.rows?.destination ?? 0;
  const truncate = els.truncateToggle.checked;
  const running = state.job?.status === "running";

  let reason = "";
  if (!state.check) reason = "Run Check schema first";
  else if (state.checkStale) reason = "Run Check schema again after changing connection details";
  else if (state.busy) reason = "Working…";
  else if (running) reason = "A migration is already running";
  else if (state.sameTarget) reason = "Source and destination are the same";
  else if (destRows > 0 && !truncate) reason = "Destination has rows — enable truncate";

  els.startBtn.disabled = Boolean(reason);
  els.startBtn.title = reason || "Copy all data now";
  updateDestNote();
}

function setLoading(button, loading, label) {
  if (loading) {
    const labelNode = button.querySelector(".btn-label");
    if (!button.dataset.label && labelNode) {
      button.dataset.label = labelNode.textContent;
    }
    button.classList.add("loading");
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    if (label && labelNode) labelNode.textContent = label;
    return;
  }
  button.classList.remove("loading");
  button.removeAttribute("aria-busy");
  const labelNode = button.querySelector(".btn-label");
  if (labelNode && button.dataset.label) labelNode.textContent = button.dataset.label;
  button.disabled = false;
}

async function loadHealth() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    const data = await response.json();
    if (response.ok && data.ok) {
      setServerStatus("online", "Server online");
    } else {
      setServerStatus("offline", "Server offline");
    }
  } catch {
    setServerStatus("offline", "Server offline");
  }
}

function resetCheckStats() {
  els.statTables.textContent = "–";
  els.statTablesNote.textContent = "source / destination";
  els.statColumns.textContent = "–";
  els.statIndexes.textContent = "–";
  els.statRows.textContent = "–";
}

function clearIssues() {
  els.blockingIssues.replaceChildren(el("div", "empty", "No data."));
  els.warnings.replaceChildren(el("div", "empty", "No data."));
  els.blockingCount.textContent = "0";
  els.warningCount.textContent = "0";
}

function renderIssues(container, issues, type, emptyText) {
  container.replaceChildren();
  if (!issues || issues.length === 0) {
    container.append(el("div", "empty", emptyText));
    return;
  }
  for (const issue of issues.slice(0, 100)) {
    const row = el("div", `issue ${type}`);
    row.append(el("span", "issue-tag", issue.category));
    const body = el("div", "issue-body");
    if (issue.table) body.append(el("span", "issue-table", issue.table));
    body.append(el("span", "issue-text", issue.message));
    row.append(body);
    container.append(row);
  }
  if (issues.length > 100) {
    container.append(el("div", "more", `+ ${formatInt(issues.length - 100)} more`));
  }
}

function renderTableCompare(data) {
  els.tableCompare.replaceChildren();
  const sourceTables = new Map(
    (data.source?.tables ?? []).map((table) => [table.name, table]),
  );
  const destinationTables = new Map(
    (data.destination?.tables ?? []).map((table) => [table.name, table]),
  );
  const issueTables = new Set();
  for (const issue of [
    ...(data.blockingIssues ?? []),
    ...(data.warnings ?? []),
  ]) {
    if (issue.table) issueTables.add(issue.table);
  }

  const names = [
    ...new Set([...sourceTables.keys(), ...destinationTables.keys()]),
  ].sort((a, b) => a.localeCompare(b));

  const head = el("div", "tc-row tc-head");
  head.append(
    el("span", "tc-name", "Table"),
    el("span", "tc-source", "Source"),
    el("span", "tc-dest", "Destination"),
    el("span", "tc-status", "Status"),
  );
  els.tableCompare.append(head);

  if (names.length === 0) {
    els.tableCompare.append(el("div", "empty", "No tables found."));
    return;
  }

  for (const name of names) {
    const source = sourceTables.get(name);
    const destination = destinationTables.get(name);
    const status = !source
      ? "extra"
      : !destination
        ? "missing"
        : issueTables.has(name)
          ? "diff"
          : "match";
    const row = el("div", "tc-row");
    row.append(el("span", "tc-name", name));
    row.append(
      el(
        "span",
        "tc-source",
        source
          ? `${formatInt(source.rows)} rows · ${formatInt(source.columns)} cols`
          : "—",
      ),
    );
    row.append(
      el(
        "span",
        "tc-dest",
        destination
          ? `${formatInt(destination.rows)} rows · ${formatInt(destination.columns)} cols`
          : "—",
      ),
    );
    row.append(el("span", `tc-status ${status}`, status));
    if (status === "diff") {
      const messages = [
        ...(data.blockingIssues ?? []),
        ...(data.warnings ?? []),
      ]
        .filter((issue) => issue.table === name)
        .map((issue) => issue.message);
      row.title = messages.join("\n");
    }
    els.tableCompare.append(row);
  }
}

function renderCheck(data) {
  const wasHidden = els.checkPanel.classList.contains("hidden");
  els.checkPanel.classList.remove("hidden");
  els.checkError.classList.add("hidden");
  els.matchBadge.className = `badge ${data.match ? "ok" : "bad"}`;
  els.matchBadge.textContent = data.match ? "Schemas match" : "Schema mismatch";
  els.checkSummary.textContent = data.match
    ? `Schemas match. Compared in ${formatInt(data.durationMs)} ms.`
    : `Schemas do not match. Fix ${formatInt(data.blockingIssues.length)} blocking issue(s).`;

  els.statTables.textContent = `${formatInt(data.summary.tables.source)} / ${formatInt(data.summary.tables.destination)}`;
  els.statTablesNote.textContent = `${formatInt(data.summary.tables.matched)} of ${formatInt(data.summary.tables.source)} match`;
  els.statColumns.textContent = `${formatInt(data.summary.columns.source)} / ${formatInt(data.summary.columns.destination)}`;
  els.statIndexes.textContent = `${formatInt(data.summary.indexes.source)} / ${formatInt(data.summary.indexes.destination)}`;
  els.statRows.textContent = `${formatInt(data.summary.rows.source)} / ${formatInt(data.summary.rows.destination)}`;

  els.blockingCount.textContent = String(data.blockingIssues.length);
  els.warningCount.textContent = String(data.warnings.length);
  renderIssues(
    els.blockingIssues,
    data.blockingIssues,
    "error",
    "No blocking issues.",
  );
  renderIssues(els.warnings, data.warnings, "warning", "No warnings.");

  renderTableCompare(data);

  els.migrationControls.classList.remove("hidden");
  const destRows = data.summary.rows.destination;
  els.truncateRow.classList.toggle("hidden", destRows === 0);
  els.truncateToggle.checked = false;

  updateDestNote();
  updateSameTarget();
  updateStartButton();

  if (wasHidden) {
    els.checkPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

async function runCheck() {
  if (state.busy) return;

  const urlsOk =
    validateUrlInput(els.sourceUrl, els.sourceError, true) &&
    validateUrlInput(els.destinationUrl, els.destinationError, true);
  const schemasOk =
    validateSchemaInput(els.sourceSchema, true) &&
    validateSchemaInput(els.destinationSchema, true);
  if (!urlsOk || !schemasOk) {
    showToast("Fix the highlighted connection details.", "warn");
    return;
  }

  const request = {
    sourceUrl: els.sourceUrl.value.trim(),
    destinationUrl: els.destinationUrl.value.trim(),
    sourceSchema: schemaValue(els.sourceSchema),
    destinationSchema: schemaValue(els.destinationSchema),
  };
  const requestKey = JSON.stringify(request);

  state.busy = true;
  setLoading(els.checkBtn, true, "Checking…");
  els.checkPanel.classList.remove("hidden");
  els.checkError.classList.add("hidden");
  els.checkSummary.textContent = "Comparing schemas… (a sleeping Neon branch can take up to 60s to wake)";
  els.matchBadge.className = "badge";
  els.matchBadge.textContent = "Checking";
  els.migrationControls.classList.add("hidden");
  updateStartButton();

  try {
    const response = await fetch("/api/schema-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    const data = await response.json().catch(() => ({}));

    if (requestKey !== currentKey()) {
      showToast(
        "Connection details changed during the check. Run it again.",
        "warn",
      );
      return;
    }

    if (!response.ok || !data.ok) {
      throw apiError(data, "Schema check failed");
    }

    state.check = data;
    state.checkStale = false;
    showStaleNote(false);
    renderCheck(data);
    setDbStatus(els.sourceStatus, `Connected · ${data.source.database}`, "ok");
    setDbStatus(
      els.destinationStatus,
      `Connected · ${data.destination.database}`,
      "ok",
    );
    showToast(
      data.match
        ? "Schema check passed."
        : "Schema mismatch — review the blocking issues.",
      data.match ? "success" : "warn",
    );
  } catch (error) {
    state.check = null;
    state.checkStale = false;
    showStaleNote(false);
    els.checkPanel.classList.remove("hidden");
    const checkDetail = error.detail ? `\n${error.detail}` : "";
    els.checkError.textContent = `${error.message || "Schema check failed"}${checkDetail}`;
    els.checkError.classList.remove("hidden");
    els.checkSummary.textContent = "Could not compare the databases.";
    els.matchBadge.className = "badge bad";
    els.matchBadge.textContent = "Check failed";
    resetCheckStats();
    clearIssues();
    els.tableCompare.replaceChildren();
    els.migrationControls.classList.add("hidden");
    setDbStatus(els.sourceStatus, "Connection failed", "bad");
    setDbStatus(els.destinationStatus, "Connection failed", "bad");
    showToast(error.message || "Schema check failed", "error");
  } finally {
    state.busy = false;
    setLoading(els.checkBtn, false);
    updateCheckButton();
    updateStartButton();
  }
}

function emptyJob(id) {
  return {
    id,
    status: "running",
    phase: "connecting",
    phaseLabel: "Connecting to databases",
    progress: 0,
    copiedRows: 0,
    totalRows: 0,
    tables: [],
    logs: [],
    warnings: [],
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    elapsedMs: 0,
    options: {
      truncate: els.truncateToggle.checked,
      batchSize: Number(els.batchSize.value) || 1000,
      sourceSchema: schemaValue(els.sourceSchema),
      destinationSchema: schemaValue(els.destinationSchema),
    },
    cancelRequested: false,
    schemaDiff: null,
    summary: null,
  };
}

function showMigrationPanel() {
  els.migrationPanel.classList.remove("hidden");
  requestAnimationFrame(() => {
    els.migrationPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function renderPhaseSteps(job) {
  let current;
  if (job.status === "completed") {
    current = 7;
  } else if (job.status === "failed" || job.status === "cancelled") {
    const progress = job.progress;
    current =
      progress >= 95
        ? 5
        : progress >= 90
          ? 6
          : progress >= 18
            ? 4
            : progress >= 15
              ? 3
              : progress >= 11
                ? 2
                : progress >= 3
                  ? 1
                  : 0;
  } else {
    current = PHASE_INDEX[job.phase] ?? 0;
  }

  els.phaseSteps.replaceChildren();
  PHASE_STEPS.forEach(([key, label], index) => {
    const step = el("div", "step");
    if (index < current) step.classList.add("done");
    if (index === current) {
      if (job.status === "completed") step.classList.add("done");
      else if (job.status === "failed") step.classList.add("failed");
      else if (job.status === "cancelled") step.classList.add("cancelled");
      else if (job.status === "running") step.classList.add("active");
    }
    step.append(el("span", "step-dot", String(index + 1)));
    step.append(el("span", "step-label", label));
    els.phaseSteps.append(step);
  });
}

function renderTables(tables) {
  els.tableProgress.replaceChildren();
  if (tables.length === 0) {
    els.tableProgress.append(el("div", "empty", "Waiting for the schema check…"));
    els.tableCount.textContent = "0 / 0";
    return;
  }
  const done = tables.filter(
    (table) => table.status === "done" || table.status === "skipped",
  ).length;
  els.tableCount.textContent = `${done} / ${tables.length}`;

  for (const table of tables) {
    const row = el("div", "tp-row");
    row.append(el("span", "tp-name", table.name));
    row.append(
      el(
        "span",
        `tp-status ${table.status}`,
        table.status || "pending",
      ),
    );
    row.append(
      el(
        "span",
        "tp-rows",
        `${formatInt(table.rowsCopied)} / ${formatInt(table.totalRows)}`,
      ),
    );
    const bar = el("div", "mini-bar");
    const fill = el("div", "mini-fill");
    const percent = Math.max(0, Math.min(100, Number(table.percent) || 0));
    fill.style.width = `${percent}%`;
    bar.append(fill);
    row.append(bar);
    els.tableProgress.append(row);
  }
}

function renderLogs(logs) {
  els.logConsole.replaceChildren();
  els.logCount.textContent = `${formatInt(logs.length)} entries`;
  if (logs.length === 0) {
    els.logConsole.append(el("div", "empty", "No log entries yet."));
    return;
  }
  for (const entry of logs.slice(-200)) {
    const line = el("div", "log-line");
    line.append(el("span", "log-time", formatTime(entry.ts)));
    line.append(el("span", `log-level ${entry.level}`, entry.level));
    line.append(el("span", "log-msg", entry.message));
    els.logConsole.append(line);
  }
  els.logConsole.scrollTop = els.logConsole.scrollHeight;
}

function renderResult(job) {
  const banner = els.resultBanner;
  banner.className = `result-banner ${job.status}`;
  banner.replaceChildren();

  const title = el(
    "h3",
    null,
    job.status === "completed"
      ? "Migration completed"
      : job.status === "cancelled"
        ? "Migration cancelled"
        : "Migration failed",
  );
  banner.append(title);

  if (job.status === "completed") {
    const rows = job.summary?.rowsCopied ?? job.copiedRows;
    const tables =
      job.summary?.tablesCopied ??
      job.tables.filter((table) => table.status === "done").length;
    const duration = job.summary?.durationMs ?? job.elapsedMs;
    banner.append(
      el(
        "p",
        null,
        `${formatInt(rows)} rows across ${formatInt(tables)} tables in ${formatDuration(duration)}.`,
      ),
    );
  } else if (job.status === "cancelled") {
    banner.append(
      el(
        "p",
        null,
        job.error?.detail ||
          "Destination transaction rolled back; no data was committed.",
      ),
    );
  } else {
    banner.append(el("p", null, job.error?.message || "Unknown error"));
    if (job.error?.detail) {
      banner.append(el("pre", null, job.error.detail));
    }
  }

  for (const warning of job.warnings || []) {
    banner.append(el("p", "warning-line", warning));
  }
}

function renderJob(job) {
  els.migrationPanel.classList.remove("hidden");
  const percent = Math.max(0, Math.min(100, Number(job.progress) || 0));
  els.progressFill.style.width = `${percent}%`;
  els.progressPercent.textContent = `${Math.round(percent)}%`;
  els.progressBar.setAttribute("aria-valuenow", String(Math.round(percent)));
  els.progressRows.textContent = `${formatInt(job.copiedRows)} / ${formatInt(job.totalRows)} rows`;
  els.progressElapsed.textContent = formatDuration(job.elapsedMs);
  els.phaseLabel.textContent = job.phaseLabel || "Working…";

  renderPhaseSteps(job);
  renderTables(job.tables || []);
  renderLogs(job.logs || []);

  els.cancelBtn.disabled = job.status !== "running";
  if (job.status === "running") {
    els.resultBanner.classList.add("hidden");
    els.startBtn.disabled = true;
  } else {
    renderResult(job);
  }
}

function stopPolling() {
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
}

function schedulePoll(delay) {
  clearTimeout(state.pollTimer);
  state.pollTimer = setTimeout(() => {
    state.pollTimer = null;
    pollJob();
  }, delay);
}

async function pollJob() {
  if (!state.jobId) return;
  if (state.polling) {
    schedulePoll(300);
    return;
  }
  state.polling = true;
  try {
    const response = await fetch(
      `/api/migrate/${encodeURIComponent(state.jobId)}`,
      { cache: "no-store" },
    );
    if (response.status === 404) {
      stopPolling();
      clearStoredJob();
      state.jobId = null;
      state.job = null;
      els.migrationPanel.classList.add("hidden");
      showToast("Job expired (the server may have restarted).", "error");
      state.checkStale = true;
      updateStartButton();
      return;
    }
    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw apiError(data, "Could not read migration status");
    }
    state.job = data.job;
    renderJob(data.job);
    if (data.job.status === "running") {
      schedulePoll(600);
    } else {
      stopPolling();
      onJobFinished(data.job);
    }
  } catch (error) {
    if (state.jobId && state.job?.status === "running") {
      schedulePoll(1500);
    } else {
      const text = [error.message, error.detail].filter(Boolean).join("\n");
      showToast(text || "Status request failed", "error");
    }
  } finally {
    state.polling = false;
  }
}

function onJobFinished(job, silent = false) {
  stopPolling();
  els.cancelBtn.disabled = true;
  state.checkStale = true;
  showStaleNote(
    true,
    "Migration finished. Run Check schema again before another migration.",
  );
  updateStartButton();

  if (!silent) {
    if (job.status === "completed") {
      showToast("Migration completed.", "success");
    } else if (job.status === "failed") {
      showToast("Migration failed. Check the details below.", "error");
    } else {
      showToast("Migration cancelled.", "warn");
    }
  }
}

function confirmMigration({ check, truncate }) {
  return new Promise((resolve) => {
    const dialog = els.confirmDialog;
    els.confirmTitle.textContent = truncate
      ? "Truncate and migrate?"
      : "Start migration?";
    els.confirmBody.replaceChildren();

    const first = el("p");
    first.append(document.createTextNode("Copy "));
    first.append(el("strong", null, formatInt(check.summary.rows.source)));
    first.append(document.createTextNode(" rows across "));
    first.append(el("strong", null, formatInt(check.summary.tables.source)));
    first.append(document.createTextNode(" tables."));

    const second = el("p");
    second.append(document.createTextNode("From "));
    second.append(
      el("strong", null, `${check.source.database} / ${check.source.schema}`),
    );
    second.append(document.createTextNode(" to "));
    second.append(
      el(
        "strong",
        null,
        `${check.destination.database} / ${check.destination.schema}`,
      ),
    );
    second.append(document.createTextNode("."));

    els.confirmBody.append(first, second);

    if (truncate) {
      els.confirmBody.append(
        el(
          "div",
          "danger-box",
          "Destination tables will be truncated before the copy. Existing destination data will be deleted.",
        ),
      );
    }
    if (check.warnings.length > 0) {
      els.confirmBody.append(
        el(
          "div",
          "warn-box",
          `${formatInt(check.warnings.length)} non-blocking schema warning(s). Review the report above.`,
        ),
      );
    }

    els.confirmOk.className = truncate ? "btn danger" : "btn success";
    els.confirmOk.textContent = truncate ? "Truncate and migrate" : "Start migration";

    dialog.returnValue = "cancel";
    try {
      dialog.showModal();
    } catch {
      resolve(false);
      return;
    }
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "confirm"),
      { once: true },
    );
  });
}

function adoptJob(id) {
  state.job = emptyJob(id);
  state.jobId = id;
  storeJob(id);
  showMigrationPanel();
  renderJob(state.job);
  pollJob();
}

async function startMigration() {
  if (state.busy) return;
  if (!state.check) {
    showToast("Run Check schema first.", "warn");
    return;
  }
  if (state.checkStale) {
    showToast("Connection details changed. Run Check schema again.", "warn");
    return;
  }
  if (state.sameTarget) {
    showToast("Source and destination are the same.", "warn");
    return;
  }

  const destRows = state.check.summary.rows.destination;
  const truncate = els.truncateToggle.checked;
  if (destRows > 0 && !truncate) {
    showToast(
      "Destination has rows. Enable truncate to replace them.",
      "warn",
    );
    els.truncateToggle.focus();
    return;
  }

  const confirmed = await confirmMigration({
    check: state.check,
    truncate,
  });
  if (!confirmed) return;

  state.busy = true;
  setLoading(els.startBtn, true, "Starting…");

  const body = {
    sourceUrl: els.sourceUrl.value.trim(),
    destinationUrl: els.destinationUrl.value.trim(),
    sourceSchema: schemaValue(els.sourceSchema),
    destinationSchema: schemaValue(els.destinationSchema),
    truncate,
    batchSize: Number(els.batchSize.value) || 1000,
  };

  try {
    const response = await fetch("/api/migrate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));

    if (response.status === 409 && data.jobId) {
      adoptJob(data.jobId);
      showToast(
        "A migration is already running. Showing its progress.",
        "info",
      );
      return;
    }

    if (!response.ok || !data.ok) {
      throw apiError(data, "Failed to start the migration");
    }

    adoptJob(data.jobId);
    showToast("Migration started.", "info");
  } catch (error) {
    const text = [error.message, error.detail].filter(Boolean).join("\n");
    showToast(text || "Failed to start the migration", "error");
  } finally {
    state.busy = false;
    setLoading(els.startBtn, false);
    updateStartButton();
  }
}

async function cancelMigration() {
  if (!state.jobId || state.job?.status !== "running") return;
  els.cancelBtn.disabled = true;
  try {
    const response = await fetch(
      `/api/migrate/${encodeURIComponent(state.jobId)}/cancel`,
      { method: "POST" },
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      const text = [data.error, data.detail].filter(Boolean).join("\n");
      showToast(text || "Could not cancel the migration", "warn");
      els.cancelBtn.disabled = false;
      return;
    }
    showToast("Cancellation requested. Rolling back…", "info");
  } catch (error) {
    showToast(error.message || "Could not cancel the migration", "error");
    els.cancelBtn.disabled = false;
  }
}

async function restoreJob() {
  if (!state.jobId) return;
  try {
    const response = await fetch(
      `/api/migrate/${encodeURIComponent(state.jobId)}`,
      { cache: "no-store" },
    );
    if (response.status === 404) {
      clearStoredJob();
      state.jobId = null;
      return;
    }
    if (!response.ok) return;
    const data = await response.json();
    if (!data.ok) return;
    state.job = data.job;
    els.migrationPanel.classList.remove("hidden");
    renderJob(data.job);
    if (data.job.status === "running") {
      schedulePoll(300);
    } else {
      onJobFinished(data.job, true);
    }
  } catch {
    /* server offline; keep the stored id for the next load */
  }
}

function showUrlErrors() {
  validateUrlInput(els.sourceUrl, els.sourceError, true);
  validateUrlInput(els.destinationUrl, els.destinationError, true);
  validateSchemaInput(els.sourceSchema, true);
  validateSchemaInput(els.destinationSchema, true);
  updateCheckButton();
}

function onConnectionInput() {
  validateUrlInput(els.sourceUrl, els.sourceError, false);
  validateUrlInput(els.destinationUrl, els.destinationError, false);
  validateSchemaInput(els.sourceSchema, false);
  validateSchemaInput(els.destinationSchema, false);
  setDbStatus(els.sourceStatus, "Not connected", "");
  setDbStatus(els.destinationStatus, "Not connected", "");
  invalidateCheck("Connection details changed. Run Check schema again.");
  updateSameTarget();
  updateCheckButton();
  updateStartButton();
}

function maybeCheck(event) {
  if (event.key === "Enter" && !els.checkBtn.disabled) {
    event.preventDefault();
    runCheck();
  }
}

function bindEvents() {
  els.checkBtn.addEventListener("click", runCheck);
  els.startBtn.addEventListener("click", startMigration);
  els.cancelBtn.addEventListener("click", cancelMigration);

  for (const input of [
    els.sourceUrl,
    els.destinationUrl,
    els.sourceSchema,
    els.destinationSchema,
  ]) {
    input.addEventListener("input", onConnectionInput);
    input.addEventListener("blur", showUrlErrors);
  }

  els.sourceUrl.addEventListener("keydown", maybeCheck);
  els.destinationUrl.addEventListener("keydown", maybeCheck);

  els.truncateToggle.addEventListener("change", () => {
    updateStartButton();
  });

  for (const button of document.querySelectorAll("[data-toggle]")) {
    button.addEventListener("click", () => {
      const input = $(button.dataset.toggle);
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      const label = show ? "Hide URL" : "Show URL";
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-pressed", String(show));
      button.title = label;
    });
  }
}

function init() {
  bindEvents();
  updateSameTarget();
  updateCheckButton();
  updateStartButton();
  loadHealth();
  restoreJob();
}

init();
