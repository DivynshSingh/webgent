import {
  SCHEMA_VERSION,
  type PlanNode,
  type ToolStrategyStep
} from '../../shared/types.js';
import { generateUuid } from '../sessions/sessionStore.js';

export interface RawPlanStepInput {
  title?: unknown;
  goal?: unknown;
  successCriteria?: unknown;
}

/** Builds a new PlanNode at a given depth in the recursive task tree. */
export function buildPlanNode(
  input: RawPlanStepInput,
  parentId: string | null,
  depth: number,
  fallbackTitle: string
): PlanNode {
  const now = Date.now();
  return {
    schemaVersion: SCHEMA_VERSION,
    id: generateUuid(),
    parentId,
    depth,
    title:
      typeof input.title === 'string' && input.title.trim()
        ? input.title.trim()
        : fallbackTitle,
    goal:
      typeof input.goal === 'string' && input.goal.trim()
        ? input.goal.trim()
        : fallbackTitle,
    successCriteria:
      typeof input.successCriteria === 'string' && input.successCriteria.trim()
        ? input.successCriteria.trim()
        : 'Observed factual outcome',
    status: 'pending',
    attempts: 0,
    subtasks: [],
    linkedRevisionIds: [],
    linkedArtifactIds: [],
    createdAt: now,
    updatedAt: now
  };
}

export function findPlanNode(nodes: PlanNode[], id: string | null): PlanNode | null {
  if (!id) return null;
  for (const node of nodes) {
    if (node.id === id) return node;
    const hit = findPlanNode(node.subtasks, id);
    if (hit) return hit;
  }
  return null;
}

export function findNextRunnableStep(nodes: PlanNode[]): PlanNode | null {
  for (const node of nodes) {
    if (node.subtasks.length > 0) {
      const child = findNextRunnableStep(node.subtasks);
      if (child) return child;
    }
    if (
      node.status === 'in_progress' ||
      node.status === 'pending' ||
      node.status === 'blocked_on_user'
    ) {
      return node;
    }
  }
  return null;
}

export function findParentPlanNode(nodes: PlanNode[], targetId: string): PlanNode | null {
  for (const node of nodes) {
    if (node.subtasks.some((c) => c.id === targetId)) return node;
    const nested = findParentPlanNode(node.subtasks, targetId);
    if (nested) return nested;
  }
  return null;
}

/**
 * Completes the targeted step with its clean conclusion, promotes any next
 * pending sibling/step to `in_progress`, and returns the next active step ID.
 */
export function completePlanStep(
  planTree: PlanNode[],
  targetId: string | null,
  conclusion: string
): { completedNode: PlanNode | null; nextActiveId: string | null } {
  const target =
    findPlanNode(planTree, targetId) ?? findNextRunnableStep(planTree);
  if (!target) {
    return { completedNode: null, nextActiveId: null };
  }

  const now = Date.now();
  target.status = 'completed';
  target.resultSummary = conclusion;
  target.updatedAt = now;

  // If all subtasks of a parent are done, mark the parent completed too.
  const parent = findParentPlanNode(planTree, target.id);
  if (
    parent &&
    parent.subtasks.length > 0 &&
    parent.subtasks.every((c) => c.status === 'completed' || c.status === 'failed')
  ) {
    parent.status = 'completed';
    parent.resultSummary = conclusion;
    parent.updatedAt = now;
  }

  const next = findNextRunnableStep(planTree);
  if (next) {
    next.status = 'in_progress';
    next.updatedAt = now;
  }
  return { completedNode: target, nextActiveId: next?.id ?? null };
}

export function markPlanBlockedOnUser(
  planTree: PlanNode[],
  activePlanNodeId: string | null,
  reason: string
): void {
  const target =
    findPlanNode(planTree, activePlanNodeId) ?? findNextRunnableStep(planTree);
  if (!target) return;
  target.status = 'blocked_on_user';
  target.resultSummary = reason;
  target.updatedAt = Date.now();
}

export function markRemainingPlanCompleted(nodes: PlanNode[]): void {
  for (const n of nodes) {
    if (n.subtasks.length > 0) {
      markRemainingPlanCompleted(n.subtasks);
    }
    if (n.status === 'pending' || n.status === 'in_progress') {
      n.status = 'completed';
      n.updatedAt = Date.now();
    }
  }
}

export function listUnfinishedPlanSteps(nodes: PlanNode[]): PlanNode[] {
  const pending: PlanNode[] = [];
  for (const n of nodes) {
    if (n.subtasks.length > 0) {
      pending.push(...listUnfinishedPlanSteps(n.subtasks));
    } else if (n.status === 'pending' || n.status === 'in_progress') {
      pending.push(n);
    }
  }
  return pending;
}

export function formatPlanStateSummary(nodes: PlanNode[], depth = 0): string {
  if (nodes.length === 0) return 'None.';
  const lines: string[] = [];
  const indent = '  '.repeat(depth);
  for (const n of nodes) {
    const out = n.resultSummary ? ` -> Output: ${n.resultSummary}` : '';
    lines.push(`${indent}- [${n.status}] ${n.title} (${n.goal})${out}`);
    if (n.subtasks.length > 0) {
      lines.push(formatPlanStateSummary(n.subtasks, depth + 1));
    }
  }
  return lines.join('\n');
}

export function summarizeToolArgs(args: Record<string, unknown>): string {
  const keys = Object.keys(args);
  if (keys.length === 0) return 'active tab';
  return keys
    .slice(0, 3)
    .map((k) => {
      const val = args[k];
      const str = typeof val === 'string' ? val : JSON.stringify(val);
      return `${k}=${str.length > 28 ? `${str.slice(0, 25)}…` : str}`;
    })
    .join(', ');
}

export function hasDistinctToolChain(chain: ToolStrategyStep[]): boolean {
  return new Set(chain.map((c) => c.tool)).size >= 2;
}

export function deduplicateConsecutive(items: string[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (out[out.length - 1] !== item) out.push(item);
  }
  return out;
}

export function buildAutoSkillName(tools: string[]): string {
  if (tools.includes('apply_page_style')) return 'Page Style Workflow';
  if (tools.includes('explore_links_in_tab_group')) return 'Link Crawl Workflow';
  if (tools.includes('open_tab')) return 'Web Research Workflow';
  if (tools.includes('edit_element')) return 'Form Edit Workflow';
  return `${tools[0] ?? 'Tool'} Chain`;
}
