"use client";

import React, { createContext, useContext } from "react";
import { getByPath } from "@json-render/core";

const RepeatCtx = createContext<unknown>(undefined);
export function RepeatScope({ item, children }: { item: unknown; children: React.ReactNode }) {
  return <RepeatCtx.Provider value={item}>{children}</RepeatCtx.Provider>;
}
export function useRepeatItem() {
  return useContext(RepeatCtx);
}

function isBinding(v: unknown): v is { $state?: string; $item?: string; $template?: string } {
  return !!v && typeof v === "object" && !Array.isArray(v) && ("$state" in v || "$item" in v || "$template" in v);
}

function resolveDisplayValue(value: unknown, state: Record<string, unknown>, item: unknown): unknown {
  if (!isBinding(value)) return value;
  if (typeof value.$state === "string") {
    return getByPath(state, value.$state);
  }
  if (typeof value.$item === "string") {
    if (item && typeof item === "object") return (item as Record<string, unknown>)[value.$item];
    return undefined;
  }
  if (typeof value.$template === "string") {
    return value.$template.replace(/\$\{([^}]+)\}/g, (_m, p) => {
      const path = String(p).trim();
      const got = getByPath(state, path.startsWith("/") ? path : `/${path}`);
      return got == null ? "" : String(got);
    });
  }
  return value;
}

export function resolveDisplayProps(props: Record<string, unknown>, state: Record<string, unknown>, item: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) out[k] = resolveDisplayValue(v, state, item);
  return out;
}

function repeatArray(repeat: any, state: Record<string, unknown>, parentItem: unknown): unknown[] | undefined {
  if (!repeat?.statePath) return undefined;
  const sp = repeat.statePath;
  if (typeof sp === "string") {
    const arr = getByPath(state, sp);
    return Array.isArray(arr) ? arr : undefined;
  }
  if (sp && typeof sp === "object" && typeof sp.$item === "string") {
    const src = parentItem && typeof parentItem === "object" ? (parentItem as Record<string, unknown>)[sp.$item] : undefined;
    return Array.isArray(src) ? src : undefined;
  }
  return undefined;
}

export function firstRepeatItem(repeat: any, state: Record<string, unknown>, parentItem: unknown): unknown {
  const arr = repeatArray(repeat, state, parentItem);
  return arr ? arr[0] : undefined;
}
