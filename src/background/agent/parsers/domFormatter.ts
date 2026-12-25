import { sanitizeUnpairedSurrogates } from '../../../shared/time.js';
import type { CompressedDomGraph } from '../../../shared/types.js';

/**
 * Formats a `CompressedDomGraph` into a compact, tree-structured representation
 * using `#nodeId` handles so the agent can traverse and act on elements cleanly.
 */
export function formatCompressedDomForLLM(graph: CompressedDomGraph): string {
  const lines: string[] = [];
  lines.push(`PAGE: ${sanitizeUnpairedSurrogates(graph.title || '(untitled)')}`);
  lines.push(`URL: ${graph.url}`);
  lines.push(
    `VIEWPORT: ${graph.viewport.width}x${graph.viewport.height}, scroll=${graph.viewport.scrollProgressPct}% (kept=${graph.stats.keptNodes}/${graph.stats.totalElementsScanned}, interactive=${graph.stats.interactiveCount}${graph.stats.truncated ? ', truncated' : ''})`
  );

  const emittedNodeIds = new Set<number>();
  if (graph.nodes.length > 0) {
    lines.push('DOM_TREE:');
    for (const node of graph.nodes.slice(0, 150)) {
      emittedNodeIds.add(node.id);
      const indent = '  '.repeat(Math.min(5, node.depth));
      const attrParts: string[] = [];
      if (node.attrs?.href) attrParts.push(`href="${sanitizeUnpairedSurrogates(node.attrs.href)}"`);
      if (node.attrs?.type) attrParts.push(`type=${node.attrs.type}`);
      if (node.attrs?.placeholder) {
        attrParts.push(`placeholder="${sanitizeUnpairedSurrogates(node.attrs.placeholder)}"`);
      }
      if (node.attrs?.ariaLabel) {
        attrParts.push(`aria="${sanitizeUnpairedSurrogates(node.attrs.ariaLabel)}"`);
      }
      if (node.attrs?.value) {
        attrParts.push(`value="${sanitizeUnpairedSurrogates(node.attrs.value)}"`);
      }
      if (node.attrs?.editable) attrParts.push('editable');
      if (node.attrs?.disabled) attrParts.push('disabled');

      const attrStr = attrParts.length > 0 ? ` {${attrParts.join(', ')}}` : '';
      const textStr = node.text ? ` "${sanitizeUnpairedSurrogates(node.text)}"` : '';
      lines.push(
        `${indent}#${node.id} <${node.tag}${node.interactive ? '*' : ''}>${textStr}${attrStr}`
      );
    }
  }

  const extraBlocks = graph.contentBlocks
    .filter((b) => !emittedNodeIds.has(b.nodeId))
    .slice(0, 10);
  if (extraBlocks.length > 0) {
    lines.push('CONTENT:');
    let chars = 0;
    for (const block of extraBlocks) {
      const line = `#${block.nodeId} <${block.tag}> ${sanitizeUnpairedSurrogates(block.text)}`;
      if (chars + line.length > 2000) break;
      lines.push(line);
      chars += line.length;
    }
  }

  return lines.join('\n');
}
