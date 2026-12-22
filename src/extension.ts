import * as vscode from 'vscode';
import { auditComposeText } from './auditor';
import { ComposeQuickFixProvider, DIAGNOSTIC_SOURCE, isComposeFileName } from './codeActions';
import { AuditConfig, AuditFinding, AuditSeverity, DEFAULT_AUDIT_CONFIG } from './types';

function getAuditConfig(): AuditConfig {
  const cfg = vscode.workspace.getConfiguration('dockerComposeQuickAudit.rules');
  return {
    DC001: cfg.get<boolean>('DC001', DEFAULT_AUDIT_CONFIG.DC001),
    DC002: cfg.get<boolean>('DC002', DEFAULT_AUDIT_CONFIG.DC002),
    DC003: cfg.get<boolean>('DC003', DEFAULT_AUDIT_CONFIG.DC003),
    DC004: cfg.get<boolean>('DC004', DEFAULT_AUDIT_CONFIG.DC004),
    DC005: cfg.get<boolean>('DC005', DEFAULT_AUDIT_CONFIG.DC005),
    DC006: cfg.get<boolean>('DC006', DEFAULT_AUDIT_CONFIG.DC006),
  };
}

function mapSeverity(severity: AuditSeverity): vscode.DiagnosticSeverity {
  switch (severity) {
    case 'Error':
      return vscode.DiagnosticSeverity.Error;
    case 'Warning':
      return vscode.DiagnosticSeverity.Warning;
    case 'Info':
      return vscode.DiagnosticSeverity.Information;
  }
}

function toDiagnostic(finding: AuditFinding): vscode.Diagnostic {
  const range = new vscode.Range(
    new vscode.Position(finding.line, finding.startCol),
    new vscode.Position(finding.line, finding.endCol)
  );
  const diagnostic = new vscode.Diagnostic(range, finding.message, mapSeverity(finding.severity));
  diagnostic.code = finding.ruleId;
  diagnostic.source = DIAGNOSTIC_SOURCE;
  return diagnostic;
}

export function activate(context: vscode.ExtensionContext): void {
  const diagnosticCollection = vscode.languages.createDiagnosticCollection(
    'docker-compose-quick-audit'
  );
  const outputChannel = vscode.window.createOutputChannel('Docker Compose Quick-Audit');

  const auditDocument = (document: vscode.TextDocument) => {
    if (!isComposeFileName(document.fileName)) {
      return;
    }
    const config = getAuditConfig();
    const result = auditComposeText(document.getText(), config);
    const diagnostics = result.findings.map(toDiagnostic);
    diagnosticCollection.set(document.uri, diagnostics);
  };

  const auditAllOpenDocuments = () => {
    for (const doc of vscode.workspace.textDocuments) {
      if (isComposeFileName(doc.fileName)) {
        auditDocument(doc);
      }
    }
  };

  // Audit already-open compose files on activation
  auditAllOpenDocuments();

  context.subscriptions.push(
    diagnosticCollection,
    outputChannel,
    vscode.workspace.onDidOpenTextDocument(auditDocument),
    vscode.workspace.onDidSaveTextDocument(auditDocument),
    vscode.workspace.onDidChangeTextDocument((event) => auditDocument(event.document)),
    vscode.workspace.onDidCloseTextDocument((doc) => diagnosticCollection.delete(doc.uri)),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('dockerComposeQuickAudit')) {
        auditAllOpenDocuments();
      }
    }),
    vscode.languages.registerCodeActionsProvider(
      { language: 'yaml' },
      new ComposeQuickFixProvider(),
      { providedCodeActionKinds: ComposeQuickFixProvider.providedCodeActionKinds }
    ),
    vscode.commands.registerCommand('docker-compose-quick-audit.showSummary', () => {
      const activeDoc = vscode.window.activeTextEditor?.document;
      const targetDocs =
        activeDoc && isComposeFileName(activeDoc.fileName)
          ? [activeDoc]
          : vscode.workspace.textDocuments.filter((d) => isComposeFileName(d.fileName));

      if (targetDocs.length === 0) {
        vscode.window.showInformationMessage(
          'Docker Compose Quick-Audit: No open Docker Compose file found.'
        );
        return;
      }

      const config = getAuditConfig();
      let totalServices = 0;
      let totalFindings = 0;
      let errors = 0;
      let warnings = 0;
      let infos = 0;

      outputChannel.clear();
      outputChannel.appendLine('=== Docker Compose Quick-Audit Summary ===');

      for (const doc of targetDocs) {
        const result = auditComposeText(doc.getText(), config);
        diagnosticCollection.set(doc.uri, result.findings.map(toDiagnostic));

        totalServices += result.services.length;
        totalFindings += result.findings.length;

        for (const f of result.findings) {
          if (f.severity === 'Error') errors++;
          else if (f.severity === 'Warning') warnings++;
          else infos++;
        }

        outputChannel.appendLine(`\nFile: ${doc.fileName}`);
        outputChannel.appendLine(
          `Services: ${result.services.length} | Findings: ${result.findings.length}`
        );
        for (const f of result.findings) {
          outputChannel.appendLine(
            `  Line ${f.line + 1} [${f.severity}] ${f.message}`
          );
        }
      }

      outputChannel.appendLine(
        `\nTotal: ${totalServices} service(s), ${totalFindings} finding(s) (${errors} error(s), ${warnings} warning(s), ${infos} info(s))`
      );
      outputChannel.show(true);

      vscode.window.showInformationMessage(
        `Docker Compose Audit: ${totalServices} service(s), ${totalFindings} finding(s) (${errors} error, ${warnings} warning, ${infos} info).`
      );
    })
  );
}

export function deactivate(): void {
  // Disposables are cleaned up via context.subscriptions
}
