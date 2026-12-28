import { invoke, isTauri } from '@tauri-apps/api/core';

/**
 * Thin client for the opt-in Prometheus exporter in the Tauri shell (src-tauri/src/metrics.rs).
 * It is a no-op in the browser and whenever the exporter is off, so callers never need to check.
 * Only counts, states and durations are sent; never users, channels, message text or tokens.
 */
let enabled: Promise<boolean> | undefined;

function isOn(): Promise<boolean> {
  enabled ??= isTauri()
    ? invoke<boolean>('metrics_enabled').catch(() => false)
    : Promise.resolve(false);
  return enabled;
}

export async function inc(name: string, labels?: Record<string, string>, by = 1) {
  if (!(await isOn())) return;
  invoke('metrics_inc', { name, labels, by }).catch(() => {});
}

export async function setGauge(name: string, value: number) {
  if (!(await isOn())) return;
  invoke('metrics_set', { name, value }).catch(() => {});
}

export async function observe(name: string, seconds: number) {
  if (!(await isOn())) return;
  invoke('metrics_observe', { name, seconds }).catch(() => {});
}
