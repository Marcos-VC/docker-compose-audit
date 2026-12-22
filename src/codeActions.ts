import * as vscode from 'vscode';

export const DIAGNOSTIC_SOURCE = 'Docker Compose Quick-Audit';

export function isComposeFileName(fileName: string): boolean {
  const baseName = fileName.split(/[\\/]/).pop() ?? '';
  return /^(docker-compose|compose).*\.ya?ml$/i.test(baseName);
}

function buildLocalhostPortReplacement(rawRangeText: string): string | null {
  const trimmed = rawRangeText.trim();
  if (!trimmed) {
    return null;
  }

  let quote = '';
  let inner = trimmed;
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    quote = trimmed[0];
    inner = trimmed.slice(1, -1);
  }

  // Skip long-syntax YAML port objects (handled manually)
  if (/^(target|published|host_ip)\s*:/i.test(inner)) {
    return null;
  }

  let updated: string;
  if (inner.startsWith('0.0.0.0:')) {
    updated = `127.0.0.1:${inner.slice('0.0.0.0:'.length)}`;
  } else if (!inner.includes(':')) {
    const protoMatch = inner.match(/^(\d+)(\/(?:tcp|udp))?$/i);
    if (protoMatch) {
      const portNum = protoMatch[1];
      const proto = protoMatch[2] ?? '';
      updated = `127.0.0.1:${portNum}:${portNum}${proto}`;
    } else {
      updated = `127.0.0.1:${inner}`;
    }
  } else {
    updated = `127.0.0.1:${inner}`;
  }

  return `${quote}${updated}${quote}`;
}

function detectServicePropertyIndent(document: vscode.TextDocument, serviceLine: number): string {
  const serviceLineText = document.lineAt(serviceLine).text;
  const serviceIndentMatch = serviceLineText.match(/^(\s*)/);
  const serviceIndent = serviceIndentMatch ? serviceIndentMatch[1] : '';

  for (let i = serviceLine + 1; i < document.lineCount; i++) {
    const lineText = document.lineAt(i).text;
    const trimmed = lineText.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const propIndentMatch = lineText.match(/^(\s*)/);
    const propIndent = propIndentMatch ? propIndentMatch[1] : '';
    if (propIndent.length > serviceIndent.length) {
      return propIndent;
    }
    break;
  }

  return `${serviceIndent}  `;
}

export class ComposeQuickFixProvider implements vscode.CodeActionProvider {
  public static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

  public provideCodeActions(
    document: vscode.TextDocument,
    _range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext
  ): vscode.CodeAction[] {
    if (!isComposeFileName(document.fileName)) {
      return [];
    }

    const actions: vscode.CodeAction[] = [];

    for (const diagnostic of context.diagnostics) {
      if (diagnostic.source !== DIAGNOSTIC_SOURCE) {
        continue;
      }

      if (diagnostic.code === 'DC004') {
        const currentText = document.getText(diagnostic.range);
        const replacement = buildLocalhostPortReplacement(currentText);
        if (replacement) {
          const action = new vscode.CodeAction(
            'Bind port to 127.0.0.1',
            vscode.CodeActionKind.QuickFix
          );
          action.diagnostics = [diagnostic];
          action.isPreferred = true;
          const edit = new vscode.WorkspaceEdit();
          edit.replace(document.uri, diagnostic.range, replacement);
          action.edit = edit;
          actions.push(action);
        }
      } else if (diagnostic.code === 'DC002') {
        const serviceLine = diagnostic.range.start.line;
        const propIndent = detectServicePropertyIndent(document, serviceLine);
        const insertPos = new vscode.Position(serviceLine + 1, 0);

        const action = new vscode.CodeAction(
          'Add restart: unless-stopped',
          vscode.CodeActionKind.QuickFix
        );
        action.diagnostics = [diagnostic];
        action.isPreferred = true;
        const edit = new vscode.WorkspaceEdit();
        edit.insert(document.uri, insertPos, `${propIndent}restart: unless-stopped\n`);
        action.edit = edit;
        actions.push(action);
      }
    }

    return actions;
  }
}
