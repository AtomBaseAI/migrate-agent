import { randomUUID } from "node:crypto";
import type {
  Job,
  JobStatus,
  JobOptions,
  LogLevel,
  Phase,
  TableProgress,
} from "./types";

const MAX_LOGS = 500;
const MAX_JOBS = 30;

const jobs = new Map<string, Job>();
let activeJob: Job | null = null;

export function createJob(options: JobOptions, tables: TableProgress[] = []): Job {
  const now = new Date().toISOString();
  const job: Job = {
    id: randomUUID(),
    status: "running",
    phase: "connecting",
    phaseLabel: "Connecting to databases",
    progress: 0,
    copiedRows: 0,
    totalRows: 0,
    tables,
    logs: [],
    warnings: [],
    error: null,
    startedAt: now,
    finishedAt: null,
    elapsedMs: 0,
    options,
    cancelRequested: false,
    schemaDiff: null,
    summary: null,
  };
  jobs.set(job.id, job);
  activeJob = job;
  if (jobs.size > MAX_JOBS) {
    const oldest = jobs.keys().next().value;
    if (oldest && jobs.get(oldest) !== activeJob) jobs.delete(oldest);
  }
  return job;
}

export function getJob(id: string): Job | null {
  return jobs.get(id) ?? null;
}

export function getActiveJob(): Job | null {
  return activeJob;
}

export function requestCancel(id: string): boolean {
  const job = jobs.get(id);
  if (!job || job.status !== "running") return false;
  job.cancelRequested = true;
  return true;
}

export function addLog(job: Job, level: LogLevel, message: string): void {
  job.logs.push({ ts: new Date().toISOString(), level, message });
  if (job.logs.length > MAX_LOGS) {
    job.logs.splice(0, job.logs.length - MAX_LOGS);
  }
}

export function setPhase(
  job: Job,
  phase: Phase,
  label: string,
  progress?: number,
): void {
  job.phase = phase;
  job.phaseLabel = label;
  if (typeof progress === "number") {
    job.progress = Math.max(job.progress, Math.min(100, progress));
  }
}

export function finishJob(
  job: Job,
  status: JobStatus,
  error?: Job["error"],
): void {
  job.status = status;
  job.finishedAt = new Date().toISOString();
  job.elapsedMs = Date.now() - new Date(job.startedAt).getTime();
  job.error = error ?? null;
  if (status === "completed") job.progress = 100;
  if (activeJob === job) activeJob = null;
}

export function snapshotJob(job: Job): Job {
  job.elapsedMs = Date.now() - new Date(job.startedAt).getTime();
  return structuredClone(job);
}
