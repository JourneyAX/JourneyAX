import { connectorToolState, type ConnectorState, type ConnectorsExtension, type EffectiveConnectorTool } from '@journeyax/business-pack';
import type { Binding, FactPath } from '../model';
import { clausesAdmit, compileRules, isStaffPerson, tablePersonOf, type CompiledRules, type RulePerson, type RulesBlock, type ToolCap } from './compile';

/**
 * What a person may use and see once the rules are applied on top of the per-tool table. The table stays the last gate: a rule can only
 * take access away. JAX IQ is for members of staff, so every function that decides what JAX IQ reads refuses any other audience.
 */

/** The state of one tool for the person asking, as the planner and the scope factory read it. */
export type RuleToolStates = (connectorId: string, tool: string) => ConnectorState;

export interface CappedToolState {
  state: ConnectorState;
  /** The table's answer, unchanged: false for a tool the pack does not list. */
  known: boolean;
  via: EffectiveConnectorTool['via'];
  /** The `change` rules that capped this person's use of the tool. */
  capRuleIds: string[];
}

/**
 * Strictness from the most open to the most closed. A local copy of the table's order, which the business-pack keeps private; a test
 * pins the two together.
 */
export const TOOL_STATE_STRICTNESS: Readonly<Record<ConnectorState, number>> = { allow: 0, ask: 1, blocked: 2 };

const rank = (state: ConnectorState): number => TOOL_STATE_STRICTNESS[state] ?? TOOL_STATE_STRICTNESS.blocked;

/** The stricter of two states: blocked beats ask, ask beats allow. */
export function stricterToolState(a: ConnectorState, b: ConnectorState): ConnectorState {
  return rank(b) > rank(a) ? b : a;
}

/**
 * The state of one tool for this person: the stricter of the per-tool table and the caps of the `change` rules. It cannot be looser
 * than the table. It does not refuse non-staff audiences by itself; `toolStatesFor` does that for JAX IQ.
 */
export function effectiveToolState(
  connectors: ConnectorsExtension | undefined,
  caps: readonly ToolCap[],
  connectorId: string,
  tool: string,
  who: RulePerson,
): CappedToolState {
  const table = connectorToolState(connectors, connectorId, tool, tablePersonOf(who));
  const capRuleIds: string[] = [];
  let state = table.state;
  for (const cap of caps) {
    if (cap.connectorId !== connectorId || cap.tool !== tool || clausesAdmit(cap.allowedWho, who)) continue;
    if (!capRuleIds.includes(cap.ruleId)) capRuleIds.push(cap.ruleId);
    state = stricterToolState(state, cap.cap);
  }
  return { state, known: table.known, via: table.via, capRuleIds };
}

/** The state lookup JAX IQ hands to `allowedFacts`: the effective state, and blocked for anyone who is not staff. */
export function toolStatesFor(connectors: ConnectorsExtension | undefined, caps: readonly ToolCap[], who: RulePerson): RuleToolStates {
  if (!isStaffPerson(who)) return () => 'blocked';
  return (connectorId, tool) => effectiveToolState(connectors, caps, connectorId, tool, who).state;
}

/** A read counts only when its tool is allowed: `ask` counts as blocked, because JAX IQ cannot wait for a person's yes. */
const isOpen = (toolStates: RuleToolStates, binding: Pick<Binding, 'system' | 'tool'>): boolean => toolStates(binding.system, binding.tool) === 'allow';

function groupBy<K, V>(items: readonly V[], key: (item: V) => K | undefined): Map<K, V[]> {
  const groups = new Map<K, V[]>();
  for (const item of items) {
    const name = key(item);
    if (name === undefined) continue;
    const members = groups.get(name) ?? [];
    members.push(item);
    groups.set(name, members);
  }
  return groups;
}

/**
 * The facts this person may see: the tool state of a fact's bound tool is not blocked AND some `see` rule allows the fact. A fact is
 * open when at least one of its bindings is on an allowed tool; a fact with no binding at all is decided by the rules alone, so a
 * question about it can still be answered "no source". No rule means denied. Anyone who is not staff gets nothing.
 */
export function allowedFacts(block: RulesBlock, who: RulePerson, toolStates: RuleToolStates, rules: CompiledRules = compileRules(block)): Set<FactPath> {
  const allowed = new Set<FactPath>();
  if (!isStaffPerson(who)) return allowed;
  const bindings = groupBy(block.bindings, (binding) => (binding.target.kind === 'fact' ? binding.target.fact : undefined));
  for (const { fact } of block.facts) {
    if (!(rules.seeByFact.get(fact) ?? []).some((rule) => clausesAdmit(rule.who, who))) continue;
    const bound = bindings.get(fact) ?? [];
    if (bound.length > 0 && !bound.some((binding) => isOpen(toolStates, binding))) continue;
    allowed.add(fact);
  }
  return allowed;
}
