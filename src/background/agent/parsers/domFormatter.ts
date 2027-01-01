import { sanitizeUnpairedSurrogates } from '../../../shared/time.js';
import type { CompressedDomGraph, DomNodeSummary } from '../../../shared/types.js';

/**
 * Formats a `CompressedDomGraph` into a compact WAI-ARIA Accessibility Tree (`AX_TREE`)
 * with `#nodeId` handles so the agent perceives semantic roles, accessible names,
 * descriptions, states, Shadow DOM / iframe provenance, and actionable controls.
 */
export function formatCompressedDomForLLM(graph: CompressedDomGraph): string {
  const lines: string[] = [];
  lines.push(`PAGE: ${sanitizeUnpairedSurrogates(graph.title || '(untitled)')}`);
  lines.push(`URL: ${graph.url}`);

  const shadowNote =
    typeof graph.stats.shadowRootsTraversed === 'number' && graph.stats.shadowRootsTraversed > 0
      ? `, shadowRoots=${graph.stats.shadowRootsTraversed}`
      : '';
  const iframeNote =
    typeof graph.stats.iframesTraversed === 'number' && graph.stats.iframesTraversed > 0
      ? `, frames=${graph.stats.iframesTraversed}`
      : '';
  lines.push(
    `VIEWPORT: ${graph.viewport.width}x${graph.viewport.height}, scroll=${graph.viewport.scrollProgressPct}% (axNodes=${graph.stats.keptNodes}/${graph.stats.totalElementsScanned}, interactive=${graph.stats.interactiveCount}${shadowNote}${iframeNote}${graph.stats.truncated ? ', truncated' : ''})`
  );

  const emittedNodeIds = new Set<number>();
  if (graph.nodes.length > 0) {
    lines.push('AX_TREE:');
    for (const node of graph.nodes.slice(0, 180)) {
      emittedNodeIds.add(node.id);
      lines.push(formatAxNodeLine(node));
    }
  }

  const extraBlocks = graph.contentBlocks
    .filter((b) => !emittedNodeIds.has(b.nodeId))
    .slice(0, 12);
  if (extraBlocks.length > 0) {
    lines.push('CONTENT:');
    let chars = 0;
    for (const block of extraBlocks) {
      const line = `#${block.nodeId} [${block.tag}] ${sanitizeUnpairedSurrogates(block.text)}`;
      if (chars + line.length > 2200) break;
      lines.push(line);
      chars += line.length;
    }
  }

  return lines.join('\n');
}

function formatAxNodeLine(node: DomNodeSummary): string {
  const indent = '  '.repeat(Math.min(6, node.depth));
  const attrs = node.attrs;
  const roleLabel =
    attrs?.level !== undefined
      ? `${node.role} level=${attrs.level}`
      : node.role || node.tag;

  const meta: string[] = [];
  if (attrs?.href) meta.push(`href="${sanitizeUnpairedSurrogates(attrs.href)}"`);
  if (attrs?.type && node.role === 'textbox') meta.push(`type=${attrs.type}`);
  if (attrs?.value) meta.push(`val="${sanitizeUnpairedSurrogates(attrs.value)}"`);
  if (attrs?.valueText) meta.push(`valueText="${sanitizeUnpairedSurrogates(attrs.valueText)}"`);
  if (attrs?.placeholder && attrs.placeholder !== node.text) {
    meta.push(`placeholder="${sanitizeUnpairedSurrogates(attrs.placeholder)}"`);
  }
  if (attrs?.description) {
    meta.push(`desc="${sanitizeUnpairedSurrogates(attrs.description)}"`);
  }
  if (attrs?.checked !== undefined) meta.push(`checked=${attrs.checked}`);
  if (attrs?.selected !== undefined) meta.push(`selected=${attrs.selected}`);
  if (attrs?.expanded !== undefined) meta.push(`expanded=${attrs.expanded}`);
  if (attrs?.pressed !== undefined) meta.push(`pressed=${attrs.pressed}`);
  if (attrs?.current) meta.push(`current=${attrs.current}`);
  if (attrs?.focused) meta.push('focused');
  if (attrs?.required) meta.push('required');
  if (attrs?.invalid) meta.push('invalid');
  if (attrs?.readonly) meta.push('readonly');
  if (attrs?.disabled) meta.push('disabled');
  if (attrs?.editable) meta.push('editable');
  if (attrs?.inShadowDom) meta.push('shadow');
  if (attrs?.inIframe) meta.push('iframe');

  const metaStr = meta.length > 0 ? ` {${meta.join(', ')}}` : '';
  const nameStr = node.text ? ` "${sanitizeUnpairedSurrogates(node.text)}"` : '';
  return `${indent}#${node.id} [${roleLabel}${node.interactive ? '*' : ''}]${nameStr}${metaStr}`;
}
