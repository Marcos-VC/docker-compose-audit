import { parseComposeServices } from './parser';
import { AuditConfig, AuditFinding, AuditResult, DEFAULT_AUDIT_CONFIG } from './types';

const SENSITIVE_ENV_REGEX = /(PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY)/i;
const ENV_REF_REGEX = /^(\$\{[A-Za-z_][A-Za-z0-9_]*([:?+-].*)?\}|\$[A-Za-z_][A-Za-z0-9_]*)$/;
const DB_PORTS = new Set(['5432', '3306', '6379', '27017']);
const LOCALHOST_IPS = new Set(['127.0.0.1', 'localhost', '::1']);

function isUnpinnedOrLatestImage(image: string): boolean {
  if (image.includes('@')) {
    // Digest-pinned image (e.g. nginx@sha256:...)
    return false;
  }
  const lastSlash = image.lastIndexOf('/');
  const imageSegment = lastSlash >= 0 ? image.slice(lastSlash + 1) : image;
  const colonIdx = imageSegment.indexOf(':');
  if (colonIdx === -1) {
    return true;
  }
  const tag = imageSegment.slice(colonIdx + 1);
  return tag === '' || tag === 'latest';
}

export function auditComposeText(
  text: string,
  config: AuditConfig = DEFAULT_AUDIT_CONFIG
): AuditResult {
  const services = parseComposeServices(text);
  const findings: AuditFinding[] = [];

  for (const service of services) {
    const propIndent = service.propertyIndent ?? service.indent + 2;

    // DC001: Unpinned :latest or untagged image
    if (config.DC001 && service.image) {
      if (isUnpinnedOrLatestImage(service.image.value)) {
        findings.push({
          ruleId: 'DC001',
          severity: 'Warning',
          message: `[DC001] Service "${service.name}" uses an untagged or :latest image ("${service.image.value}"). Pin a specific version tag.`,
          serviceName: service.name,
          line: service.image.location.line,
          startCol: service.image.location.startCol,
          endCol: service.image.location.endCol,
        });
      }
    }

    // DC002: Missing restart policy
    if (config.DC002 && !service.hasRestart) {
      findings.push({
        ruleId: 'DC002',
        severity: 'Info',
        message: `[DC002] Service "${service.name}" is missing a restart policy (e.g. restart: unless-stopped).`,
        serviceName: service.name,
        line: service.line,
        startCol: service.startCol,
        endCol: service.endCol,
        metadata: {
          servicePropertyIndent: propIndent,
          insertLine: service.line + 1,
        },
      });
    }

    // DC003: Hardcoded secret in environment
    if (config.DC003) {
      for (const env of service.environment) {
        if (env.hasValue && SENSITIVE_ENV_REGEX.test(env.key) && !ENV_REF_REGEX.test(env.value)) {
          findings.push({
            ruleId: 'DC003',
            severity: 'Warning',
            message: `[DC003] Service "${service.name}" has a hardcoded secret in environment variable "${env.key}". Use a \${VAR} reference instead.`,
            serviceName: service.name,
            line: env.location.line,
            startCol: env.location.startCol,
            endCol: env.location.endCol,
          });
        }
      }
    }

    // DC004: Database port bound to all interfaces
    if (config.DC004) {
      for (const port of service.ports) {
        const isDbPort =
          (port.containerPort && DB_PORTS.has(port.containerPort)) ||
          (port.hostPort && DB_PORTS.has(port.hostPort));

        if (!isDbPort) {
          continue;
        }

        const isBoundToLocalhost = port.hostIp ? LOCALHOST_IPS.has(port.hostIp) : false;
        if (!isBoundToLocalhost) {
          findings.push({
            ruleId: 'DC004',
            severity: 'Warning',
            message: `[DC004] Service "${service.name}" exposes database port (${port.raw}) on all interfaces. Bind it to 127.0.0.1.`,
            serviceName: service.name,
            line: port.location.line,
            startCol: port.location.startCol,
            endCol: port.location.endCol,
            metadata: {
              portRaw: port.raw,
              isLongSyntax: port.isLongSyntax,
            },
          });
        }
      }
    }

    // DC005: privileged: true enabled
    if (config.DC005 && service.privileged?.value === true) {
      findings.push({
        ruleId: 'DC005',
        severity: 'Error',
        message: `[DC005] Service "${service.name}" runs with privileged: true, which grants full host capabilities.`,
        serviceName: service.name,
        line: service.privileged.location.line,
        startCol: service.privileged.location.startCol,
        endCol: service.privileged.location.endCol,
      });
    }

    // DC006: Missing healthcheck
    if (config.DC006 && !service.hasHealthcheck) {
      findings.push({
        ruleId: 'DC006',
        severity: 'Info',
        message: `[DC006] Service "${service.name}" does not declare a healthcheck.`,
        serviceName: service.name,
        line: service.line,
        startCol: service.startCol,
        endCol: service.endCol,
      });
    }
  }

  return { services, findings };
}
