import { ParsedEnvEntry, ParsedPortEntry, ParsedService, ParsedValueLocation } from './types';

function stripInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      if (i === 0 || line[i - 1] !== '\\') {
        inDouble = !inDouble;
      }
    } else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) {
        return line.slice(0, i);
      }
    }
  }
  return line;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function getIndent(line: string): number {
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === ' ') {
      count++;
    } else if (line[i] === '\t') {
      count += 2;
    } else {
      break;
    }
  }
  return count;
}

function parseShortPort(rawInput: string, location: ParsedValueLocation): ParsedPortEntry {
  const raw = unquote(rawInput);
  // Strip protocol suffix like /tcp or /udp for parsing
  const withoutProto = raw.replace(/\/(tcp|udp)$/i, '').trim();

  let hostIp: string | undefined;
  let hostPort: string | undefined;
  let containerPort: string | undefined;

  if (withoutProto.startsWith('[')) {
    // IPv6 bracketed host IP, e.g. [::1]:5432:5432
    const closeBracket = withoutProto.indexOf(']');
    if (closeBracket !== -1) {
      hostIp = withoutProto.slice(1, closeBracket);
      const rest = withoutProto.slice(closeBracket + 1).replace(/^:/, '');
      const parts = rest.split(':');
      if (parts.length === 1) {
        containerPort = parts[0];
      } else if (parts.length >= 2) {
        hostPort = parts[0];
        containerPort = parts[1];
      }
    }
  } else {
    const parts = withoutProto.split(':');
    if (parts.length === 1) {
      containerPort = parts[0];
    } else if (parts.length === 2) {
      hostPort = parts[0];
      containerPort = parts[1];
    } else if (parts.length >= 3) {
      hostIp = parts[0];
      hostPort = parts[1];
      containerPort = parts[2];
    }
  }

  return {
    raw,
    hostIp,
    hostPort,
    containerPort,
    isLongSyntax: false,
    location,
  };
}

function parseEnvListItem(itemText: string, lineIndex: number, itemStartCol: number, rawLine: string): ParsedEnvEntry | null {
  const cleaned = unquote(itemText);
  const eqIdx = cleaned.indexOf('=');
  if (eqIdx !== -1) {
    const key = cleaned.slice(0, eqIdx).trim();
    const rawVal = cleaned.slice(eqIdx + 1).trim();
    const value = unquote(rawVal);
    return {
      key,
      value,
      hasValue: value.length > 0,
      location: {
        line: lineIndex,
        startCol: itemStartCol,
        endCol: rawLine.length,
      },
    };
  }

  const colonIdx = cleaned.indexOf(':');
  if (colonIdx !== -1) {
    const key = cleaned.slice(0, colonIdx).trim();
    const rawVal = cleaned.slice(colonIdx + 1).trim();
    const value = unquote(rawVal);
    return {
      key,
      value,
      hasValue: value.length > 0,
      location: {
        line: lineIndex,
        startCol: itemStartCol,
        endCol: rawLine.length,
      },
    };
  }

  if (cleaned.length > 0) {
    return {
      key: cleaned,
      value: '',
      hasValue: false,
      location: {
        line: lineIndex,
        startCol: itemStartCol,
        endCol: rawLine.length,
      },
    };
  }

  return null;
}

export function parseComposeServices(text: string): ParsedService[] {
  const lines = text.split(/\r?\n/);
  const services: ParsedService[] = [];

  let inServicesBlock = false;
  let servicesIndent = -1;
  let serviceIndent = -1;
  let currentService: ParsedService | null = null;
  let activeSection: 'environment' | 'ports' | 'other' | null = null;
  let sectionIndent = -1;

  // State for long-syntax port object in `ports:` list
  let pendingLongPort: {
    hostIp?: string;
    hostPort?: string;
    containerPort?: string;
    location: ParsedValueLocation;
  } | null = null;

  const flushLongPort = () => {
    if (pendingLongPort && currentService) {
      currentService.ports.push({
        raw: `${pendingLongPort.hostIp ? pendingLongPort.hostIp + ':' : ''}${pendingLongPort.hostPort ?? ''}:${pendingLongPort.containerPort ?? ''}`,
        hostIp: pendingLongPort.hostIp,
        hostPort: pendingLongPort.hostPort,
        containerPort: pendingLongPort.containerPort,
        isLongSyntax: true,
        location: pendingLongPort.location,
      });
      pendingLongPort = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const noComment = stripInlineComment(rawLine);
    const trimmed = noComment.trim();

    if (!trimmed || trimmed === '---' || trimmed === '...') {
      continue;
    }

    const indent = getIndent(noComment);

    if (!inServicesBlock) {
      const topMatch = trimmed.match(/^services\s*:\s*$/);
      if (topMatch) {
        inServicesBlock = true;
        servicesIndent = indent;
      }
      continue;
    }

    // Exit `services:` block if we encounter another top-level key
    if (indent <= servicesIndent) {
      flushLongPort();
      break;
    }

    // Determine service-level indentation from the first child under `services:`
    if (serviceIndent === -1) {
      serviceIndent = indent;
    }

    if (indent === serviceIndent) {
      flushLongPort();
      activeSection = null;
      sectionIndent = -1;

      const svcMatch = trimmed.match(/^([A-Za-z0-9_.-]+|"[^"]+"|'[^']+')\s*:\s*$/);
      if (svcMatch) {
        const name = unquote(svcMatch[1]);
        const startCol = rawLine.indexOf(svcMatch[1]);
        currentService = {
          name,
          line: i,
          startCol: startCol >= 0 ? startCol : indent,
          endCol: (startCol >= 0 ? startCol : indent) + svcMatch[1].length,
          indent,
          propertyIndent: null,
          lastLine: i,
          hasRestart: false,
          hasHealthcheck: false,
          environment: [],
          ports: [],
        };
        services.push(currentService);
      }
      continue;
    }

    if (!currentService) {
      continue;
    }

    currentService.lastLine = i;

    if (currentService.propertyIndent === null) {
      currentService.propertyIndent = indent;
    }

    // Property at the service's direct property level
    if (indent === currentService.propertyIndent && !trimmed.startsWith('-')) {
      flushLongPort();
      activeSection = null;
      sectionIndent = -1;

      const propMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
      if (!propMatch) {
        continue;
      }

      const key = propMatch[1];
      const rawValue = propMatch[2].trim();
      const valStartCol = rawValue.length > 0 ? rawLine.indexOf(rawValue, indent + key.length) : indent;
      const location: ParsedValueLocation = {
        line: i,
        startCol: valStartCol >= 0 ? valStartCol : indent,
        endCol: valStartCol >= 0 ? valStartCol + rawValue.length : rawLine.length,
      };

      if (key === 'image') {
        const value = unquote(rawValue);
        if (value.length > 0) {
          currentService.image = { value, location };
        }
      } else if (key === 'restart') {
        currentService.hasRestart = true;
      } else if (key === 'healthcheck') {
        currentService.hasHealthcheck = true;
        activeSection = 'other';
        sectionIndent = indent;
      } else if (key === 'privileged') {
        const value = unquote(rawValue).toLowerCase() === 'true';
        currentService.privileged = { value, location };
      } else if (key === 'environment') {
        activeSection = 'environment';
        sectionIndent = indent;
      } else if (key === 'ports') {
        activeSection = 'ports';
        sectionIndent = indent;
      } else {
        activeSection = 'other';
        sectionIndent = indent;
      }
      continue;
    }

    // Nested items inside `environment:` or `ports:`
    if (indent > sectionIndent && activeSection === 'environment') {
      if (trimmed.startsWith('-')) {
        const dashIdx = noComment.indexOf('-');
        const afterDash = noComment.slice(dashIdx + 1).trim();
        const itemStartCol = rawLine.indexOf(afterDash, dashIdx + 1);
        const entry = parseEnvListItem(
          afterDash,
          i,
          itemStartCol >= 0 ? itemStartCol : dashIdx + 1,
          noComment.trimEnd()
        );
        if (entry) {
          currentService.environment.push(entry);
        }
      } else {
        const kvMatch = trimmed.match(/^([A-Za-z0-9_.-]+|"[^"]+"|'[^']+')\s*:\s*(.*)$/);
        if (kvMatch) {
          const key = unquote(kvMatch[1]);
          const value = unquote(kvMatch[2]);
          currentService.environment.push({
            key,
            value,
            hasValue: value.length > 0,
            location: {
              line: i,
              startCol: indent,
              endCol: noComment.trimEnd().length,
            },
          });
        }
      }
      continue;
    }

    if (indent > sectionIndent && activeSection === 'ports') {
      if (trimmed.startsWith('-')) {
        flushLongPort();
        const dashIdx = noComment.indexOf('-');
        const afterDash = noComment.slice(dashIdx + 1).trim();
        const itemStartCol = rawLine.indexOf(afterDash, dashIdx + 1);
        const loc: ParsedValueLocation = {
          line: i,
          startCol: itemStartCol >= 0 ? itemStartCol : dashIdx + 1,
          endCol: itemStartCol >= 0 ? itemStartCol + afterDash.length : noComment.trimEnd().length,
        };

        const longKeyMatch = afterDash.match(/^(target|published|host_ip)\s*:\s*(.*)$/);
        if (longKeyMatch) {
          pendingLongPort = { location: loc };
          const k = longKeyMatch[1];
          const v = unquote(longKeyMatch[2]);
          if (k === 'target') pendingLongPort.containerPort = v;
          if (k === 'published') pendingLongPort.hostPort = v;
          if (k === 'host_ip') pendingLongPort.hostIp = v;
        } else if (afterDash.length > 0) {
          currentService.ports.push(parseShortPort(afterDash, loc));
        }
      } else if (pendingLongPort) {
        const longKeyMatch = trimmed.match(/^(target|published|host_ip)\s*:\s*(.*)$/);
        if (longKeyMatch) {
          const k = longKeyMatch[1];
          const v = unquote(longKeyMatch[2]);
          if (k === 'target') pendingLongPort.containerPort = v;
          if (k === 'published') pendingLongPort.hostPort = v;
          if (k === 'host_ip') pendingLongPort.hostIp = v;
        }
      }
    }
  }

  flushLongPort();
  return services;
}
