# Docker Compose Quick-Audit

**Docker Compose Quick-Audit** is a fast, lightweight, **zero-dependency** VS Code linter and security auditor for Docker Compose files (`docker-compose*.yml`, `docker-compose*.yaml`, `compose*.yml`, `compose*.yaml`).

Catch common Docker Compose misconfigurations, exposed database ports, hardcoded secrets, unpinned `:latest` images, and missing reliability policies directly in your editor and the **Problems** panel—with one-click **Quick Fixes**.

## Features

- **Zero Runtime Dependencies**: Built purely with the VS Code API and a lightweight indentation-based YAML parser—no external packages, no supply-chain bloat.
- **Instant Diagnostics**: Automatically audits Compose files when opened, edited, saved, or when extension settings change.
- **One-Click Quick Fixes**:
  - **Bind database ports to `127.0.0.1`** (`DC004`)
  - **Add `restart: unless-stopped`** (`DC002`)
- **Configurable Rules**: Enable or disable any rule individually in VS Code settings.
- **Audit Summary Command**: Run `Docker Compose Audit: Show Summary` from the Command Palette to view service and issue counts in the Output panel and notifications.

## Audit Rules

| Rule | Severity | Title | Description | Quick Fix |
| :--- | :--- | :--- | :--- | :--- |
| **DC001** | Warning | Unpinned `:latest` or untagged image | Flags `image:` values ending in `:latest` or missing an explicit version tag. | — |
| **DC002** | Info | Missing restart policy | Warns when a service does not define `restart:`. | **Add `restart: unless-stopped`** |
| **DC003** | Warning | Hardcoded secret in environment | Detects sensitive env vars (`PASSWORD`, `SECRET`, `TOKEN`, `API_KEY`, `PRIVATE_KEY`) with literal values instead of `${VAR}` references. | — |
| **DC004** | Warning | Database port bound to all interfaces | Flags common DB ports (`5432`, `3306`, `6379`, `27017`) not bound to `127.0.0.1:`. | **Bind port to `127.0.0.1`** |
| **DC005** | Error | `privileged: true` enabled | Flags services running in privileged mode with full host capabilities. | — |
| **DC006** | Info | Missing healthcheck | Warns when a service does not declare a `healthcheck:`. | — |

## Examples

### Before (Issues Detected)

```yaml
services:
  db:
    image: postgres:latest          # DC001: Unpinned :latest tag
    environment:
      POSTGRES_PASSWORD: mysecret   # DC003: Hardcoded secret
    ports:
      - "5432:5432"                 # DC004: Exposed on all interfaces
                                    # DC002: Missing restart policy
                                    # DC006: Missing healthcheck

  worker:
    image: alpine:3.20
    privileged: true                # DC005: Privileged mode enabled
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "true"]
```

### After (Hardened Compose File)

```yaml
services:
  db:
    image: postgres:16.2-alpine
    restart: unless-stopped
    environment:
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    ports:
      - "127.0.0.1:5432:5432"
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 30s
      timeout: 5s
      retries: 3

  worker:
    image: alpine:3.20
    privileged: false
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "true"]
```

## Extension Settings

Every rule can be toggled on or off in your VS Code `settings.json`:

```json
{
  "dockerComposeQuickAudit.rules.DC001": true,
  "dockerComposeQuickAudit.rules.DC002": true,
  "dockerComposeQuickAudit.rules.DC003": true,
  "dockerComposeQuickAudit.rules.DC004": true,
  "dockerComposeQuickAudit.rules.DC005": true,
  "dockerComposeQuickAudit.rules.DC006": true
}
```

## Commands

- **`Docker Compose Audit: Show Summary`** (`docker-compose-quick-audit.showSummary`): Audits the active (or open) Docker Compose file(s) and prints a breakdown of services and findings to the **Docker Compose Quick-Audit** Output Channel and a notification.

## Packaging

To build a `.vsix` package locally:

```bash
npm install
npm run compile
npx @vscode/vsce package
```

## License

MIT
