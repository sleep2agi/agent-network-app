import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import type { HubConfig } from './api';
import { fetchAuthMe, forgetAuthMeFor, putModelDisplayPreference } from './user-admin-api';

const KEY = 'anet.showModelInfo.v1';
const PENDING = KEY + '.pending';
const EVENT = 'anet-model-display-changed';
const web = Platform.OS === 'web';
const path = () => FileSystem.documentDirectory + 'model_display_v1.json';
type Prefs = { showModelInfo: boolean; pendingFor?: string };
const defaults: Prefs = { showModelInfo: true };
const listeners = new Set<() => void>();

function readWeb(): Prefs {
  try {
    const value = localStorage.getItem(KEY);
    if (value === 'true' || value === 'false') {
      return { showModelInfo: value === 'true', pendingFor: localStorage.getItem(PENDING) ?? undefined };
    }
  } catch { /* Storage disabled. */ }
  return defaults;
}

let prefs = web ? readWeb() : defaults;
let memoryOnly = false;
let loaded: Promise<void> | undefined;
let writing = Promise.resolve();

export const getShowModelInfo = () => prefs.showModelInfo;
function refresh() {
  if (memoryOnly) return;
  const next = readWeb();
  if (next.showModelInfo !== prefs.showModelInfo || next.pendingFor !== prefs.pendingFor) apply(next);
}
function storage(event: StorageEvent) {
  if (event.key === null || event.key === KEY || event.key === PENDING) refresh();
}

// One listener pair per window, including standalone daemon windows outside AppRoot.
export function subscribeModelDisplay(listener: () => void) {
  if (web && listeners.size === 0) {
    globalThis.addEventListener('storage', storage);
    globalThis.addEventListener(EVENT, refresh);
    refresh();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (web && listeners.size === 0) {
      globalThis.removeEventListener('storage', storage);
      globalThis.removeEventListener(EVENT, refresh);
    }
  };
}
export const useShowModelInfo = () => useSyncExternalStore(subscribeModelDisplay, getShowModelInfo, getShowModelInfo);

function apply(next: Prefs) {
  const changed = prefs.showModelInfo !== next.showModelInfo;
  prefs = next;
  if (changed) listeners.forEach(listener => listener());
  return changed;
}

// AppRoot hydrates the native preference alongside the outbox, before mounting any chat.
export function loadModelDisplayPrefs(): Promise<void> {
  if (web || !FileSystem.documentDirectory) return Promise.resolve();
  return loaded ??= (async () => {
    const before = prefs;
    try {
      const saved = JSON.parse(await FileSystem.readAsStringAsync(path()));
      if (prefs === before && typeof saved?.showModelInfo === 'boolean') {
        apply({ showModelInfo: saved.showModelInfo, pendingFor: typeof saved.pendingFor === 'string' ? saved.pendingFor : undefined });
      }
    } catch { /* Missing or corrupt file: default on. */ }
  })();
}

function save(next: Prefs): Promise<void> {
  const changed = apply(next);
  if (web) {
    try {
      if (changed || next.pendingFor || memoryOnly) localStorage.setItem(KEY, String(next.showModelInfo));
      if (next.pendingFor) localStorage.setItem(PENDING, next.pendingFor);
      else localStorage.removeItem(PENDING);
      memoryOnly = false;
    } catch { memoryOnly = true; }
    if (changed) globalThis.dispatchEvent(new Event(EVENT));
  } else if (FileSystem.documentDirectory) {
    writing = writing.then(() => FileSystem.writeAsStringAsync(path(), JSON.stringify(next))).catch(() => {});
  }
  return writing;
}

// Scope offline retries to the signed-in account without storing a token.
const owner = (cfg: HubConfig) => cfg.profileId || cfg.username
  ? JSON.stringify([cfg.serverUrl, cfg.username || cfg.profileId])
  : undefined;
let syncing = Promise.resolve();
export async function syncModelDisplayToHub(cfg: HubConfig, showModelInfo: boolean): Promise<void> {
  const sent = prefs;
  syncing = syncing.then(async () => {
    try {
      await putModelDisplayPreference(cfg, showModelInfo);
      // A different window can write before its storage event reaches us.
      if (web) refresh();
      if (prefs === sent && sent.pendingFor && sent.pendingFor === owner(cfg) && sent.showModelInfo === showModelInfo) {
        await save({ showModelInfo });
      }
    } catch { /* Offline or older Hub (404/405/501): keep the local choice. */ }
  });
  await syncing;
}

export async function setShowModelInfo(cfg: HubConfig, showModelInfo: boolean): Promise<void> {
  const persisted = save({ showModelInfo, pendingFor: owner(cfg) });
  await Promise.all([persisted, syncModelDisplayToHub(cfg, showModelInfo)]);
}

export function watchModelDisplayPrefs(cfg: HubConfig) {
  let active = true;
  const unsubscribe = subscribeModelDisplay(() => forgetAuthMeFor(cfg));
  const retry = () => {
    if (prefs.pendingFor && prefs.pendingFor === owner(cfg)) void syncModelDisplayToHub(cfg, prefs.showModelInfo);
  };
  if (web) globalThis.addEventListener('online', retry);
  const state = web ? null : AppState.addEventListener('change', next => { if (next === 'active') retry(); });
  const before = prefs;
  // Share the existing /me request. Neither a late login nor a different account
  // may acknowledge an unsynced local choice.
  void fetchAuthMe(cfg).then(({ show_model_info: value }) => {
    if (!active || prefs !== before || typeof value !== 'boolean') return;
    if (prefs.pendingFor) {
      if (prefs.pendingFor !== owner(cfg)) return;
      if (prefs.showModelInfo !== value) retry();
      else void save({ showModelInfo: value });
    } else if (prefs.showModelInfo !== value) void save({ showModelInfo: value });
  }).catch(() => {});
  return () => {
    active = false;
    unsubscribe();
    if (web) globalThis.removeEventListener('online', retry);
    state?.remove();
  };
}
