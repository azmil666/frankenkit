import { FrankenKitError } from '@frankenkit/core';

export interface AstNode {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

export interface RemovalRange {
  readonly start: number;
  readonly end: number;
}

export interface StripRouteModuleResult {
  readonly code: string;
  readonly map: {
    readonly version: 3;
    sources: string[];
    sourcesContent: string[];
    names: string[];
    mappings: string;
  };
}

const SERVER_EXPORT_NAMES = new Set(['loader', 'action']);

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeVlq(value: number): string {
  let vlq = value < 0 ? (-value << 1) + 1 : value << 1;
  let encoded = '';
  do {
    let digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) {
      digit |= 32;
    }
    encoded += BASE64_CHARS[digit] ?? '';
  } while (vlq > 0);
  return encoded;
}

function mergeRanges(ranges: readonly RemovalRange[]): RemovalRange[] {
  if (ranges.length === 0) {
    return [];
  }
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: RemovalRange[] = [];
  let current = sorted[0];
  if (!current) {
    return [];
  }
  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i];
    if (!next) {
      continue;
    }
    if (next.start <= current.end) {
      current = { start: current.start, end: Math.max(current.end, next.end) };
    } else {
      merged.push(current);
      current = next;
    }
  }
  merged.push(current);
  return merged;
}

function buildRedactedSource(code: string, merged: readonly RemovalRange[]): string {
  if (merged.length === 0) {
    return code;
  }
  let redacted = '';
  let cursor = 0;
  for (const range of merged) {
    if (range.start > cursor) {
      redacted += code.slice(cursor, range.start);
    }
    // Preserve newlines so line/column mappings for kept client code stay exact while blanking stripped code.
    const removedSlice = code.slice(range.start, range.end);
    redacted += removedSlice.replace(/[^\n\r]/g, ' ');
    cursor = range.end;
  }
  if (cursor < code.length) {
    redacted += code.slice(cursor);
  }
  return redacted;
}

function applyRemovalsWithMap(
  code: string,
  ranges: readonly RemovalRange[],
  fileId: string,
): StripRouteModuleResult {
  const merged = mergeRanges(ranges);
  let output = '';
  let cursor = 0;

  // Track original line/col for kept segments to emit valid v3 line mappings.
  const keptSegments: Array<{ readonly origStart: number; readonly text: string }> = [];
  for (const range of merged) {
    if (range.start > cursor) {
      const text = code.slice(cursor, range.start);
      keptSegments.push({ origStart: cursor, text });
      output += text;
    }
    cursor = range.end;
  }
  if (cursor < code.length) {
    const text = code.slice(cursor);
    keptSegments.push({ origStart: cursor, text });
    output += text;
  }

  // Precompute original line starts for O(log n) offset -> (line, col).
  const origLineStarts: number[] = [0];
  for (let i = 0; i < code.length; i += 1) {
    if (code.charCodeAt(i) === 10) {
      origLineStarts.push(i + 1);
    }
  }

  function offsetToOrigPos(offset: number): { readonly line: number; readonly col: number } {
    let low = 0;
    let high = origLineStarts.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const start = origLineStarts[mid] ?? 0;
      if (start <= offset) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    const line = Math.max(0, high);
    const col = offset - (origLineStarts[line] ?? 0);
    return { line, col };
  }

  // Emit one mapping segment at the start of each generated line/kept segment.
  const lineMappings: string[][] = [[]];
  let prevGenCol = 0;
  let prevOrigLine = 0;
  let prevOrigCol = 0;
  let genCol = 0;

  for (const seg of keptSegments) {
    let segOffset = 0;
    const lines = seg.text.split('\n');
    for (let li = 0; li < lines.length; li += 1) {
      const lineText = lines[li] ?? '';
      if (li > 0) {
        lineMappings.push([]);
        genCol = 0;
        prevGenCol = 0;
      }
      if (lineText.length > 0) {
        const origPos = offsetToOrigPos(seg.origStart + segOffset);
        const segment =
          encodeVlq(genCol - prevGenCol) +
          encodeVlq(0) +
          encodeVlq(origPos.line - prevOrigLine) +
          encodeVlq(origPos.col - prevOrigCol);
        lineMappings[lineMappings.length - 1]?.push(segment);
        prevGenCol = genCol;
        prevOrigLine = origPos.line;
        prevOrigCol = origPos.col;
      }
      genCol += lineText.length;
      segOffset += lineText.length + 1;
    }
  }

  const redactedSource = buildRedactedSource(code, merged);

  return {
    code: output,
    map: {
      version: 3,
      sources: [fileId],
      sourcesContent: [redactedSource],
      names: [],
      mappings: lineMappings.map((segs) => segs.join(',')).join(';'),
    },
  };
}

function isAstNode(value: unknown): value is AstNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string' &&
    typeof (value as { start?: unknown }).start === 'number' &&
    typeof (value as { end?: unknown }).end === 'number'
  );
}

function collectPatternNames(pattern: unknown, out: Set<string>): void {
  if (!isAstNode(pattern)) {
    return;
  }
  switch (pattern.type) {
    case 'Identifier':
      if (typeof pattern['name'] === 'string') {
        out.add(pattern['name']);
      }
      break;
    case 'ObjectPattern': {
      const props = pattern['properties'];
      if (Array.isArray(props)) {
        for (const prop of props) {
          if (isAstNode(prop)) {
            if (prop.type === 'RestElement') {
              collectPatternNames(prop['argument'], out);
            } else {
              collectPatternNames(prop['value'], out);
            }
          }
        }
      }
      break;
    }
    case 'ArrayPattern': {
      const elements = pattern['elements'];
      if (Array.isArray(elements)) {
        for (const el of elements) {
          collectPatternNames(el, out);
        }
      }
      break;
    }
    case 'RestElement':
      collectPatternNames(pattern['argument'], out);
      break;
    case 'AssignmentPattern':
      collectPatternNames(pattern['left'], out);
      break;
  }
}

function collectPatternReferences(
  pattern: unknown,
  scope: ReadonlySet<string>,
  refs: Set<string>,
): void {
  if (!isAstNode(pattern)) {
    return;
  }
  switch (pattern.type) {
    case 'AssignmentPattern':
      collectReferences(pattern['right'], scope, refs);
      collectPatternReferences(pattern['left'], scope, refs);
      break;
    case 'ObjectPattern': {
      const props = pattern['properties'];
      if (Array.isArray(props)) {
        for (const prop of props) {
          if (isAstNode(prop)) {
            if (prop.type === 'RestElement') {
              collectPatternReferences(prop['argument'], scope, refs);
            } else {
              if (prop['computed'] === true) {
                collectReferences(prop['key'], scope, refs);
              }
              collectPatternReferences(prop['value'], scope, refs);
            }
          }
        }
      }
      break;
    }
    case 'ArrayPattern': {
      const elements = pattern['elements'];
      if (Array.isArray(elements)) {
        for (const el of elements) {
          collectPatternReferences(el, scope, refs);
        }
      }
      break;
    }
    case 'RestElement':
      collectPatternReferences(pattern['argument'], scope, refs);
      break;
  }
}

function isPureLiteral(node: unknown): boolean {
  if (!isAstNode(node) || node.type !== 'Literal') {
    return false;
  }
  const value = node['value'];
  return (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
  );
}

function isPureClass(node: AstNode): boolean {
  if (node['superClass'] != null) {
    return false;
  }
  if (Array.isArray(node['decorators']) && node['decorators'].length > 0) {
    return false;
  }
  const body = node['body'];
  if (isAstNode(body) && Array.isArray(body['body'])) {
    for (const member of body['body']) {
      if (isAstNode(member)) {
        if (member.type === 'StaticBlock' || member['computed'] === true) {
          return false;
        }
        if (Array.isArray(member['decorators']) && member['decorators'].length > 0) {
          return false;
        }
        if (
          member.type === 'PropertyDefinition' &&
          member['static'] === true &&
          member['value'] != null &&
          !isPureExpression(member['value'])
        ) {
          return false;
        }
      }
    }
  }
  return true;
}

function isPureExpression(node: unknown): boolean {
  if (!isAstNode(node)) {
    return false;
  }
  switch (node.type) {
    case 'Literal':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      return true;
    case 'ClassExpression':
      return isPureClass(node);
    case 'UnaryExpression': {
      const op = node['operator'];
      if (op === '!' || op === 'void' || op === 'typeof') {
        return isPureExpression(node['argument']);
      }
      if (op === '+' || op === '-' || op === '~') {
        const arg = node['argument'];
        return (
          isAstNode(arg) &&
          arg.type === 'Literal' &&
          (typeof arg['value'] === 'number' ||
            typeof arg['value'] === 'boolean' ||
            arg['value'] === null)
        );
      }
      return false;
    }
    case 'TemplateLiteral': {
      const exprs = node['expressions'];
      return Array.isArray(exprs) && exprs.every((e) => isPureLiteral(e));
    }
    case 'ArrayExpression': {
      const elements = node['elements'];
      return Array.isArray(elements) && elements.every((el) => el === null || isPureExpression(el));
    }
    case 'ObjectExpression': {
      const props = node['properties'];
      return (
        Array.isArray(props) &&
        props.every(
          (p) =>
            isAstNode(p) &&
            p.type === 'Property' &&
            p['computed'] !== true &&
            isPureExpression(p['value']),
        )
      );
    }
    default:
      return false;
  }
}

function collectBlockLexicalNames(stmts: readonly unknown[], out: Set<string>): void {
  for (const stmt of stmts) {
    if (!isAstNode(stmt)) {
      continue;
    }
    if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') {
      const id = stmt['id'];
      if (isAstNode(id) && typeof id['name'] === 'string') {
        out.add(id['name']);
      }
    } else if (stmt.type === 'VariableDeclaration') {
      const decls = stmt['declarations'];
      if (Array.isArray(decls)) {
        for (const decl of decls) {
          if (isAstNode(decl)) {
            collectPatternNames(decl['id'], out);
          }
        }
      }
    }
  }
}

function collectReferences(node: unknown, shadowed: ReadonlySet<string>, refs: Set<string>): void {
  if (!isAstNode(node)) {
    if (Array.isArray(node)) {
      for (const item of node) {
        collectReferences(item, shadowed, refs);
      }
    }
    return;
  }

  switch (node.type) {
    case 'Identifier': {
      const name = node['name'];
      if (typeof name === 'string' && !shadowed.has(name)) {
        refs.add(name);
      }
      return;
    }
    case 'MemberExpression': {
      collectReferences(node['object'], shadowed, refs);
      if (node['computed'] === true) {
        collectReferences(node['property'], shadowed, refs);
      }
      return;
    }
    case 'Property': {
      if (node['computed'] === true) {
        collectReferences(node['key'], shadowed, refs);
      }
      collectReferences(node['value'], shadowed, refs);
      return;
    }
    case 'MethodDefinition':
    case 'PropertyDefinition': {
      if (node['computed'] === true) {
        collectReferences(node['key'], shadowed, refs);
      }
      collectReferences(node['value'], shadowed, refs);
      return;
    }
    case 'LabeledStatement':
      collectReferences(node['body'], shadowed, refs);
      return;
    case 'BreakStatement':
    case 'ContinueStatement':
    case 'ImportDeclaration':
      return;
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression': {
      const paramScope = new Set(shadowed);
      const id = node['id'];
      if (node.type === 'FunctionExpression' && isAstNode(id) && typeof id['name'] === 'string') {
        paramScope.add(id['name']);
      }
      const params = node['params'];
      if (Array.isArray(params)) {
        for (const param of params) {
          collectPatternNames(param, paramScope);
        }
        for (const param of params) {
          collectPatternReferences(param, paramScope, refs);
        }
      }
      const bodyScope = new Set(paramScope);
      const body = node['body'];
      if (isAstNode(body) && body.type === 'BlockStatement' && Array.isArray(body['body'])) {
        collectBlockLexicalNames(body['body'], bodyScope);
      }
      collectReferences(body, bodyScope, refs);
      return;
    }
    case 'ClassExpression':
    case 'ClassDeclaration': {
      const classScope = new Set(shadowed);
      const id = node['id'];
      if (node.type === 'ClassExpression' && isAstNode(id) && typeof id['name'] === 'string') {
        classScope.add(id['name']);
      }
      collectReferences(node['superClass'], shadowed, refs);
      collectReferences(node['body'], classScope, refs);
      return;
    }
    case 'SwitchStatement': {
      collectReferences(node['discriminant'], shadowed, refs);
      const switchScope = new Set(shadowed);
      const cases = node['cases'];
      if (Array.isArray(cases)) {
        for (const switchCase of cases) {
          if (isAstNode(switchCase) && Array.isArray(switchCase['consequent'])) {
            collectBlockLexicalNames(switchCase['consequent'], switchScope);
          }
        }
        for (const switchCase of cases) {
          if (isAstNode(switchCase)) {
            collectReferences(switchCase['test'], switchScope, refs);
            collectReferences(switchCase['consequent'], switchScope, refs);
          }
        }
      }
      return;
    }
    case 'BlockStatement': {
      const blockScope = new Set(shadowed);
      if (Array.isArray(node['body'])) {
        collectBlockLexicalNames(node['body'], blockScope);
        collectReferences(node['body'], blockScope, refs);
      }
      return;
    }
    case 'StaticBlock': {
      const staticScope = new Set(shadowed);
      if (Array.isArray(node['body'])) {
        collectBlockLexicalNames(node['body'], staticScope);
        collectReferences(node['body'], staticScope, refs);
      }
      return;
    }
    case 'CatchClause': {
      const catchScope = new Set(shadowed);
      collectPatternNames(node['param'], catchScope);
      collectPatternReferences(node['param'], catchScope, refs);
      collectReferences(node['body'], catchScope, refs);
      return;
    }
    case 'ForStatement': {
      const forScope = new Set(shadowed);
      if (isAstNode(node['init']) && node['init'].type === 'VariableDeclaration') {
        collectBlockLexicalNames([node['init']], forScope);
      }
      collectReferences(node['init'], forScope, refs);
      collectReferences(node['test'], forScope, refs);
      collectReferences(node['update'], forScope, refs);
      collectReferences(node['body'], forScope, refs);
      return;
    }
    case 'ForInStatement':
    case 'ForOfStatement': {
      const forScope = new Set(shadowed);
      if (isAstNode(node['left']) && node['left'].type === 'VariableDeclaration') {
        collectBlockLexicalNames([node['left']], forScope);
      } else {
        collectReferences(node['left'], forScope, refs);
      }
      collectReferences(node['right'], forScope, refs);
      collectReferences(node['body'], forScope, refs);
      return;
    }
    case 'VariableDeclarator': {
      collectPatternReferences(node['id'], shadowed, refs);
      collectReferences(node['init'], shadowed, refs);
      return;
    }
    default: {
      for (const [key, value] of Object.entries(node)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') {
          continue;
        }
        collectReferences(value, shadowed, refs);
      }
    }
  }
}

function getExportedName(spec: AstNode): string | undefined {
  const exported = spec['exported'];
  if (!isAstNode(exported)) {
    return undefined;
  }
  if (exported.type === 'Identifier' && typeof exported['name'] === 'string') {
    return exported['name'];
  }
  if (exported.type === 'Literal' && typeof exported['value'] === 'string') {
    return exported['value'];
  }
  return undefined;
}

function getLocalName(spec: AstNode): string | undefined {
  const local = spec['local'];
  if (isAstNode(local) && local.type === 'Identifier' && typeof local['name'] === 'string') {
    return local['name'];
  }
  return undefined;
}

function expandStatementRemoval(code: string, start: number, end: number): RemovalRange {
  let finalEnd = end;
  while (finalEnd < code.length && (code[finalEnd] === ' ' || code[finalEnd] === '\t')) {
    finalEnd += 1;
  }
  if (code[finalEnd] === '\r' && code[finalEnd + 1] === '\n') {
    finalEnd += 2;
  } else if (code[finalEnd] === '\n') {
    finalEnd += 1;
  }
  return { start, end: finalEnd };
}

function removeListItems(
  code: string,
  allItems: readonly AstNode[],
  removedSet: ReadonlySet<AstNode>,
): RemovalRange[] {
  const ranges: RemovalRange[] = [];
  for (let i = 0; i < allItems.length; i += 1) {
    const item = allItems[i];
    if (!item || !removedSet.has(item)) {
      continue;
    }
    // Find next kept item or previous kept item to consume comma cleanly.
    let end = item.end;
    let start = item.start;

    const hasNextKept = allItems.slice(i + 1).some((n) => !removedSet.has(n));
    if (hasNextKept) {
      let cursor = end;
      while (cursor < code.length && /\s/.test(code[cursor] ?? '')) {
        cursor += 1;
      }
      if (code[cursor] === ',') {
        cursor += 1;
        while (cursor < code.length && (code[cursor] === ' ' || code[cursor] === '\t')) {
          cursor += 1;
        }
        end = cursor;
      }
    } else {
      let cursor = start - 1;
      while (cursor >= 0 && /\s/.test(code[cursor] ?? '')) {
        cursor -= 1;
      }
      if (code[cursor] === ',') {
        start = cursor;
      }
    }
    ranges.push({ start, end });
  }
  return ranges;
}

interface TopLevelBinding {
  readonly boundNames: ReadonlySet<string>;
  readonly node: AstNode;
  readonly statement: AstNode;
  readonly kind: 'import-spec' | 'var-decl' | 'decl-stmt';
}

/**
 * Strips server-only `loader` and `action` exports and their exclusively reachable
 * declarations and imports from a client route module, preserving shared client code
 * and side-effect imports.
 */
export function stripClientRouteModule(
  code: string,
  parse: (source: string) => AstNode,
  fileId: string,
): StripRouteModuleResult | undefined {
  const program = parse(code);
  const body = program['body'];
  if (!Array.isArray(body)) {
    return undefined;
  }

  const removalRanges: RemovalRange[] = [];
  const removedStatements = new Set<AstNode>();
  const removedSpecifiersByStmt = new Map<AstNode, Set<AstNode>>();
  const survivingRootNodes: unknown[] = [];
  const bindings: TopLevelBinding[] = [];

  for (const rawStmt of body) {
    if (!isAstNode(rawStmt)) {
      continue;
    }

    if (rawStmt.type === 'ExportAllDeclaration') {
      throw new FrankenKitError(
        `[frankenkit] Wildcard re-export "export *" is not supported in route modules ("${fileId}"). Use explicit named exports instead.`,
        { code: 'FRANKENKIT_UNSUPPORTED_ROUTE_EXPORT', statusCode: 500 },
      );
    }

    if (rawStmt.type === 'ImportDeclaration') {
      const specs = rawStmt['specifiers'];
      if (!Array.isArray(specs) || specs.length === 0) {
        // Side-effect-only import: always preserve.
        continue;
      }
      for (const spec of specs) {
        if (isAstNode(spec)) {
          const names = new Set<string>();
          const local = getLocalName(spec);
          if (local) {
            names.add(local);
          }
          bindings.push({
            boundNames: names,
            node: spec,
            statement: rawStmt,
            kind: 'import-spec',
          });
        }
      }
      continue;
    }

    if (rawStmt.type === 'ExportNamedDeclaration') {
      const decl = rawStmt['declaration'];
      if (isAstNode(decl)) {
        if (decl.type === 'FunctionDeclaration' || decl.type === 'ClassDeclaration') {
          const id = decl['id'];
          const name = isAstNode(id) && typeof id['name'] === 'string' ? id['name'] : undefined;
          if (name && SERVER_EXPORT_NAMES.has(name)) {
            removedStatements.add(rawStmt);
            removalRanges.push(expandStatementRemoval(code, rawStmt.start, rawStmt.end));
          } else {
            survivingRootNodes.push(rawStmt);
          }
        } else if (decl.type === 'VariableDeclaration') {
          const decls = Array.isArray(decl['declarations'])
            ? decl['declarations'].filter(isAstNode)
            : [];
          const serverDecls = decls.filter((d) => {
            const id = d['id'];
            if (isAstNode(id) && id.type === 'Identifier' && typeof id['name'] === 'string') {
              return SERVER_EXPORT_NAMES.has(id['name']);
            }
            const patternNames = new Set<string>();
            collectPatternNames(id, patternNames);
            for (const name of patternNames) {
              if (SERVER_EXPORT_NAMES.has(name)) {
                throw new FrankenKitError(
                  `[frankenkit] Destructured export of "${name}" is not supported in route modules ("${fileId}"). Export "loader" and "action" as direct named declarations instead.`,
                  { code: 'FRANKENKIT_UNSUPPORTED_ROUTE_EXPORT', statusCode: 500 },
                );
              }
            }
            return false;
          });
          if (serverDecls.length === decls.length && decls.length > 0) {
            removedStatements.add(rawStmt);
            removalRanges.push(expandStatementRemoval(code, rawStmt.start, rawStmt.end));
          } else if (serverDecls.length > 0) {
            const serverSet = new Set(serverDecls);
            removalRanges.push(...removeListItems(code, decls, serverSet));
            for (const d of decls) {
              if (!serverSet.has(d)) {
                survivingRootNodes.push(d);
              }
            }
          } else {
            survivingRootNodes.push(rawStmt);
          }
        } else {
          survivingRootNodes.push(rawStmt);
        }
        continue;
      }

      const specs = Array.isArray(rawStmt['specifiers'])
        ? rawStmt['specifiers'].filter(isAstNode)
        : [];
      const serverSpecs = specs.filter((s) => {
        const expName = getExportedName(s);
        return expName !== undefined && SERVER_EXPORT_NAMES.has(expName);
      });

      if (serverSpecs.length === 0) {
        if (rawStmt['source'] == null) {
          for (const s of specs) {
            const local = getLocalName(s);
            if (local) {
              survivingRootNodes.push({ type: 'Identifier', name: local, start: 0, end: 0 });
            }
          }
        }
        continue;
      }

      if (serverSpecs.length === specs.length) {
        removedStatements.add(rawStmt);
        removalRanges.push(expandStatementRemoval(code, rawStmt.start, rawStmt.end));
      } else {
        const serverSet = new Set(serverSpecs);
        removedSpecifiersByStmt.set(rawStmt, serverSet);
        removalRanges.push(...removeListItems(code, specs, serverSet));
        if (rawStmt['source'] == null) {
          for (const s of specs) {
            if (!serverSet.has(s)) {
              const local = getLocalName(s);
              if (local) {
                survivingRootNodes.push({ type: 'Identifier', name: local, start: 0, end: 0 });
              }
            }
          }
        }
      }
      continue;
    }

    if (rawStmt.type === 'FunctionDeclaration') {
      const names = new Set<string>();
      const id = rawStmt['id'];
      if (isAstNode(id) && typeof id['name'] === 'string') {
        names.add(id['name']);
      }
      bindings.push({
        boundNames: names,
        node: rawStmt,
        statement: rawStmt,
        kind: 'decl-stmt',
      });
      continue;
    }

    if (rawStmt.type === 'ClassDeclaration') {
      if (!isPureClass(rawStmt)) {
        survivingRootNodes.push(rawStmt);
        continue;
      }
      const names = new Set<string>();
      const id = rawStmt['id'];
      if (isAstNode(id) && typeof id['name'] === 'string') {
        names.add(id['name']);
      }
      bindings.push({
        boundNames: names,
        node: rawStmt,
        statement: rawStmt,
        kind: 'decl-stmt',
      });
      continue;
    }

    if (rawStmt.type === 'VariableDeclaration') {
      const decls = Array.isArray(rawStmt['declarations'])
        ? rawStmt['declarations'].filter(isAstNode)
        : [];
      for (const decl of decls) {
        const init = decl['init'];
        if (init != null && !isPureExpression(init)) {
          // Conservatively preserve top-level declarations with observable initializers.
          survivingRootNodes.push(decl);
          continue;
        }
        const names = new Set<string>();
        collectPatternNames(decl['id'], names);
        bindings.push({
          boundNames: names,
          node: decl,
          statement: rawStmt,
          kind: 'var-decl',
        });
      }
      continue;
    }

    // ExportDefaultDeclaration and any top-level statements remain surviving roots.
    survivingRootNodes.push(rawStmt);
  }

  if (removalRanges.length === 0) {
    return undefined;
  }

  // Iterative fixed-point pruning of unreachable top-level bindings & imports.
  const prunedBindings = new Set<TopLevelBinding>();
  let changed = true;
  while (changed) {
    changed = false;
    const refs = new Set<string>();
    const emptyShadow = new Set<string>();

    for (const root of survivingRootNodes) {
      collectReferences(root, emptyShadow, refs);
    }
    for (const binding of bindings) {
      if (prunedBindings.has(binding) || binding.kind === 'import-spec') {
        continue;
      }
      collectReferences(binding.node, emptyShadow, refs);
    }

    for (const binding of bindings) {
      if (prunedBindings.has(binding) || binding.boundNames.size === 0) {
        continue;
      }
      let anyUsed = false;
      for (const name of binding.boundNames) {
        if (refs.has(name)) {
          anyUsed = true;
          break;
        }
      }
      if (!anyUsed) {
        prunedBindings.add(binding);
        changed = true;
      }
    }
  }

  // Group pruned declarations and imports into surgical removal ranges.
  const prunedByStmt = new Map<AstNode, Set<AstNode>>();
  for (const binding of prunedBindings) {
    if (binding.kind === 'decl-stmt') {
      removedStatements.add(binding.statement);
      removalRanges.push(
        expandStatementRemoval(code, binding.statement.start, binding.statement.end),
      );
    } else {
      let set = prunedByStmt.get(binding.statement);
      if (!set) {
        set = new Set<AstNode>();
        prunedByStmt.set(binding.statement, set);
      }
      set.add(binding.node);
    }
  }

  for (const [stmt, prunedSet] of prunedByStmt) {
    if (removedStatements.has(stmt)) {
      continue;
    }
    const allItemsRaw =
      stmt.type === 'ImportDeclaration' ? stmt['specifiers'] : stmt['declarations'];
    const allItems = Array.isArray(allItemsRaw) ? allItemsRaw.filter(isAstNode) : [];
    if (allItems.length > 0 && prunedSet.size === allItems.length) {
      removedStatements.add(stmt);
      removalRanges.push(expandStatementRemoval(code, stmt.start, stmt.end));
    } else {
      removalRanges.push(...removeListItems(code, allItems, prunedSet));
    }
  }

  return applyRemovalsWithMap(code, removalRanges, fileId);
}
