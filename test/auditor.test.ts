import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { auditComposeText } from '../src/auditor';
import { DEFAULT_AUDIT_CONFIG } from '../src/types';

describe('Docker Compose Quick-Audit', () => {
  it('detects DC001 for :latest and untagged images, including registry ports', () => {
    const yaml = `
services:
  a:
    image: nginx:latest
    restart: always
    healthcheck:
      test: ["CMD", "true"]
  b:
    image: localhost:5000/my-app
    restart: always
    healthcheck:
      test: ["CMD", "true"]
  c:
    image: postgres:16.2-alpine
    restart: always
    healthcheck:
      test: ["CMD", "true"]
  d:
    image: nginx@sha256:abcdef123456
    restart: always
    healthcheck:
      test: ["CMD", "true"]
`;
    const result = auditComposeText(yaml);
    const dc001 = result.findings.filter((f) => f.ruleId === 'DC001');
    assert.equal(dc001.length, 2);
    assert.deepEqual(
      dc001.map((f) => f.serviceName),
      ['a', 'b']
    );
  });

  it('detects DC002 for missing restart policy and DC006 for missing healthcheck', () => {
    const yaml = `
services:
  worker:
    image: alpine:3.20
  healthy:
    image: alpine:3.20
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "true"]
`;
    const result = auditComposeText(yaml);
    const dc002 = result.findings.filter((f) => f.ruleId === 'DC002');
    const dc006 = result.findings.filter((f) => f.ruleId === 'DC006');
    assert.equal(dc002.length, 1);
    assert.equal(dc002[0].serviceName, 'worker');
    assert.equal(dc006.length, 1);
    assert.equal(dc006[0].serviceName, 'worker');
  });

  it('detects DC003 for hardcoded secrets in both list and map environment syntax', () => {
    const yaml = `
services:
  app:
    image: node:20-alpine
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "true"]
    environment:
      - API_KEY=hardcoded_key_123
      - AUTH_TOKEN=\${AUTH_TOKEN}
      - NORMAL_VAR=hello
  db:
    image: postgres:16-alpine
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "true"]
    environment:
      POSTGRES_PASSWORD: "plaintext_password"
      PRIVATE_KEY: \${MY_PRIVATE_KEY:-}
      APP_SECRET: $APP_SECRET
`;
    const result = auditComposeText(yaml);
    const dc003 = result.findings.filter((f) => f.ruleId === 'DC003');
    assert.equal(dc003.length, 2);
    assert.equal(dc003[0].serviceName, 'app');
    assert.equal(dc003[1].serviceName, 'db');
  });

  it('detects DC004 for database ports not bound to 127.0.0.1', () => {
    const yaml = `
services:
  pg_open:
    image: postgres:16
    restart: always
    healthcheck:
      test: ["CMD", "true"]
    ports:
      - "5432:5432"
  mongo_all:
    image: mongo:7
    restart: always
    healthcheck:
      test: ["CMD", "true"]
    ports:
      - "0.0.0.0:27017:27017"
  mysql_safe:
    image: mysql:8.4
    restart: always
    healthcheck:
      test: ["CMD", "true"]
    ports:
      - "127.0.0.1:3306:3306"
  web:
    image: nginx:1.27
    restart: always
    healthcheck:
      test: ["CMD", "true"]
    ports:
      - "8080:80"
`;
    const result = auditComposeText(yaml);
    const dc004 = result.findings.filter((f) => f.ruleId === 'DC004');
    assert.equal(dc004.length, 2);
    assert.deepEqual(
      dc004.map((f) => f.serviceName),
      ['pg_open', 'mongo_all']
    );
  });

  it('detects DC005 for privileged: true', () => {
    const yaml = `
services:
  priv:
    image: alpine:3.20
    restart: always
    privileged: true
    healthcheck:
      test: ["CMD", "true"]
  normal:
    image: alpine:3.20
    restart: always
    privileged: false
    healthcheck:
      test: ["CMD", "true"]
`;
    const result = auditComposeText(yaml);
    const dc005 = result.findings.filter((f) => f.ruleId === 'DC005');
    assert.equal(dc005.length, 1);
    assert.equal(dc005[0].serviceName, 'priv');
    assert.equal(dc005[0].severity, 'Error');
  });

  it('respects rule toggle configuration', () => {
    const yaml = `
services:
  db:
    image: postgres:latest
    privileged: true
`;
    const result = auditComposeText(yaml, {
      ...DEFAULT_AUDIT_CONFIG,
      DC001: false,
      DC002: false,
      DC005: false,
      DC006: false,
    });
    assert.equal(result.findings.length, 0);
  });

  it('audits test/sample.compose.yml with expected findings', () => {
    const samplePath = path.resolve(__dirname, '../../test/sample.compose.yml');
    const content = fs.readFileSync(samplePath, 'utf8');
    const result = auditComposeText(content);

    assert.equal(result.services.length, 3);
    const ruleIds = result.findings.map((f) => f.ruleId).sort();
    assert.deepEqual(ruleIds, ['DC001', 'DC002', 'DC003', 'DC004', 'DC005', 'DC006']);
  });
});
