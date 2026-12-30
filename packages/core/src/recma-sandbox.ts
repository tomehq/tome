import { visit, SKIP, type Visitor } from "estree-util-visit";

type Node = Parameters<Visitor>[0];
type Program = Extract<Node, { type: "Program" }>;
type Pattern = Extract<Node, { type: "VariableDeclarator" }>["id"];

// ── BLOCKED IDENTIFIERS ──────────────────────────────────

/** Globals that must never be referenced as standalone identifiers or MemberExpression roots */
const BLOCKED_GLOBALS = new Set([
  // Network
  "fetch", "XMLHttpRequest", "WebSocket", "EventSource",
  // Eval / code generation
  "eval", "Function",
  // DOM
  "window", "document", "navigator",
  // Storage
  "localStorage", "sessionStorage", "indexedDB",
  // Scope escape
  "process", "global", "require", "globalThis", "self", "top", "parent", "frames",
  // Timers
  "setTimeout", "setInterval",
  // Worker spawning
  "Worker", "SharedWorker",
]);

export interface RecmaSandboxOptions {
  /** Blocked global identifiers to allow explicitly */
  allowedExpressions?: string[];
}

function isFunction(node: Node) {
  return node.type === "FunctionDeclaration" || node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression";
}

// Collect bindings first so references before a declaration see the same scope.
function localBindings(tree: Program) {
  const scopes = new Map<Node, Set<string>>();
  function bind(scope: Node, pattern: Pattern) {
    switch (pattern.type) {
      case "Identifier":
        if (!BLOCKED_GLOBALS.has(pattern.name)) return;
        if (!scopes.has(scope)) scopes.set(scope, new Set());
        scopes.get(scope)!.add(pattern.name);
        break;
      case "AssignmentPattern": bind(scope, pattern.left); break;
      case "RestElement": bind(scope, pattern.argument); break;
      case "ArrayPattern":
        for (const item of pattern.elements) if (item) bind(scope, item);
        break;
      case "ObjectPattern":
        for (const prop of pattern.properties) bind(scope, prop.type === "RestElement" ? prop.argument : prop.value);
        break;
    }
  }

  visit(tree, (node, _key, _index, ancestors) => {
    if (isFunction(node)) {
      for (const param of node.params) bind(node, param);
      if (node.type === "FunctionExpression" && node.id) bind(node, node.id);
    }
    if (node.type === "ClassExpression" && node.id) bind(node, node.id);
    if (node.type === "CatchClause" && node.param) bind(node, node.param);
    if (node.type === "ImportDeclaration") {
      for (const specifier of node.specifiers) bind(tree, specifier.local);
    }
    if (node.type === "VariableDeclaration" || node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") {
      const enclosing = [...ancestors].reverse();
      const scope = enclosing.find(parent =>
        parent.type === "BlockStatement" || parent.type === "StaticBlock" || parent.type === "SwitchStatement" ||
        parent.type === "ForStatement" || parent.type === "ForInStatement" || parent.type === "ForOfStatement"
      ) ?? tree;
      if (node.type === "VariableDeclaration") {
        let owner = scope;
        if (node.kind === "var") {
          const boundary = enclosing.find(parent => isFunction(parent) || parent.type === "StaticBlock");
          owner = boundary && isFunction(boundary) ? boundary.body : boundary ?? tree;
        }
        for (const declaration of node.declarations) bind(owner, declaration.id);
      } else if (node.id) bind(scope, node.id);
    }
  });
  return scopes;
}

function loc(node: any): string {
  if (node.start != null) return ` (offset ${node.start})`;
  if (node.loc?.start) return ` (${node.loc.start.line}:${node.loc.start.column})`;
  return "";
}

// ── PLUGIN ───────────────────────────────────────────────

export function recmaSandbox(options: RecmaSandboxOptions = {}) {
  const allowed = new Set(options.allowedExpressions || []);

  return (tree: Program, file: any) => {
    const scopes = localBindings(tree);
    visit(tree, (node, _key, _index, ancestors) => {
      // Exported declarations can contain expressions that run on import.
      if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration") return SKIP;

      // ── Dynamic import() ──
      if (node.type === "ImportExpression") {
        file.fail(
          `MDX sandbox: dynamic import() is not allowed${loc(node)}`,
          node
        );
      }

      // ── ThisExpression ──
      if (node.type === "ThisExpression") {
        file.fail(
          `MDX sandbox: 'this' is not allowed in sandboxed MDX${loc(node)}`,
          node
        );
      }

      // ── Identifier (standalone reference) ──
      if (node.type === "Identifier") {
        const name = node.name;

        // Skip: property names in non-computed member expressions (props.fetch is fine)
        const parent = ancestors.at(-1);
        if (
          parent?.type === "MemberExpression" &&
          parent.property === node &&
          !parent.computed
        ) {
          return;
        }

        // Skip: object keys in ObjectExpression/Property
        if (parent?.type === "Property" && parent.key === node && !parent.computed && !parent.shorthand) {
          return;
        }

        if (parent?.type === "ExportSpecifier" && parent.exported === node) return;
        if (!BLOCKED_GLOBALS.has(name) || allowed.has(name)) return;
        const local = ancestors.some((scope, index) => {
          // Switch declarations are in scope for cases, not the expression before them.
          if (scope.type === "SwitchStatement" && scope.discriminant === (ancestors[index + 1] ?? node)) return false;
          return scopes.get(scope)?.has(name);
        });
        if (!local) {
          file.fail(
            `MDX sandbox: access to '${name}' is not allowed${loc(node)}`,
            node
          );
        }
      }
    });
  };
}

export default recmaSandbox;
