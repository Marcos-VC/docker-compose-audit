export type RuleId = 'DC001' | 'DC002' | 'DC003' | 'DC004' | 'DC005' | 'DC006';

export type AuditSeverity = 'Error' | 'Warning' | 'Info';

export type AuditConfig = Record<RuleId, boolean>;

export const DEFAULT_AUDIT_CONFIG: AuditConfig = {
  DC001: true,
  DC002: true,
  DC003: true,
  DC004: true,
  DC005: true,
  DC006: true,
};

export interface ParsedValueLocation {
  line: number;
  startCol: number;
  endCol: number;
}

export interface ParsedEnvEntry {
  key: string;
  value: string;
  hasValue: boolean;
  location: ParsedValueLocation;
}

export interface ParsedPortEntry {
  raw: string;
  hostIp?: string;
  hostPort?: string;
  containerPort?: string;
  isLongSyntax: boolean;
  location: ParsedValueLocation;
}

export interface ParsedService {
  name: string;
  line: number;
  startCol: number;
  endCol: number;
  indent: number;
  propertyIndent: number | null;
  lastLine: number;
  image?: {
    value: string;
    location: ParsedValueLocation;
  };
  hasRestart: boolean;
  hasHealthcheck: boolean;
  privileged?: {
    value: boolean;
    location: ParsedValueLocation;
  };
  environment: ParsedEnvEntry[];
  ports: ParsedPortEntry[];
}

export interface AuditFindingMetadata {
  servicePropertyIndent?: number;
  insertLine?: number;
  portRaw?: string;
  isLongSyntax?: boolean;
}

export interface AuditFinding {
  ruleId: RuleId;
  severity: AuditSeverity;
  message: string;
  serviceName: string;
  line: number;
  startCol: number;
  endCol: number;
  metadata?: AuditFindingMetadata;
}

export interface AuditResult {
  services: ParsedService[];
  findings: AuditFinding[];
}
