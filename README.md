# WiFi Connect Skills

The `agents/` directory contains everything needed to set up and manage WiFi Connect routers across their full lifecycle.

## Structure

```
agents/
  metadata.schema.json     # JSON Schema for skill metadata (lifecycle-aware)
  packages/
    cli/                   # The @wificonnect/cli npm package (install globally)
    mikrotik/              # Declarative skill: metadata.yaml + commands/
    omada/
    unifi/
    generic/
    tp-link/
```

## Two setup paths

### Path 1: AI Agent CLI (recommended)

Install the CLI globally:

```bash
npm install -g @wificonnect/cli
```

Then run the interactive setup:

```bash
wifi-connect-agent login --api-key=<your-api-key>
wifi-connect-agent install --router-type=mikrotik --site-id=<site-id> --router-ip=192.168.1.1
wifi-connect-agent verify --api-key=<your-api-key> --site-id=<site-id>
```

**Advanced setup** (shows all config fields like VLANs, subnets, DNS names):

```bash
wifi-connect-agent install --router-type=mikrotik --site-id=<site-id> --router-ip=192.168.1.1 --depth=advanced
```

**Non-interactive / CI mode** (provide all required flags):

```bash
wifi-connect-agent install --router-type=mikrotik --site-id=<site-id> --router-ip=192.168.1.1 --non-interactive --mgmt-vlan=10 --guest-vlan=20 --guest-ssid=GuestWiFi
```

The AI agent handles: **backup, configuration, registration, and verification automatically**.
It generates the authoritative bootstrap script from the API (which includes SSID discovery, pre-install backup, registration token embedding, and agent deployment) rather than using hardcoded templates.

### Path 2: Manual (copy/paste script)

From the WiFi Connect Owner onboarding page (Step 3):
1. Choose your router vendor
2. Enter minimal config (SSH username/password or controller credentials)
3. Click "Generate Router Setup Script"
4. Copy the Registration Token and Script Download URL
5. Paste the script into your router's management interface
6. Set up a scheduler to run it every 60 seconds

## Skill packages

Each vendor package (`agents/packages/<vendor>/`) contains:

| File | Purpose |
|------|---------|
| `metadata.yaml` | Skill metadata, config fields, credentials required, **command_stages** |
| `commands/` | Command YAML files (discovery, setup, deploy, health-check, etc.) |
| `validation/` | Pre-flight and post-flight checks |
| `troubleshooting/` | Lockout recovery procedures |

These are declarative definitions that AI agents and humans read to understand how to configure each router type.

### Lifecycle-aware skills

Each skill's `metadata.yaml` now includes:
- **`config_fields.advanced`**: Fields shown only in `--depth=advanced` mode (VLANs, subnets, DNS names)
- **`command_stages`**: Maps each command to its lifecycle stage:
  - `onboarding` — Initial setup (discovery, pre-flight, deploy-agent, post-flight)
  - `configuration` — Network config (VLANs, SSIDs, captive portal, firewall)
  - `operations` — Day-2 ops (health-check, update-script)
  - `recovery` — Troubleshooting (reboot, factory-reset, lockout-recovery)

This allows the CLI (or other tooling) to run only the relevant stage, e.g., `wifi-connect-agent run-stage --stage=recovery`.

## Supported router types

| Type | Management | Best For |
|------|-----------|----------|
| mikrotik | SSH | RouterOS HotSpot (DIY, low cost) |
| omada | Controller API | TP-Link Omada SDN Controller |
| unifi | Controller API | Ubiquiti UniFi Controller |
| tp-link | API | TP-Link standalone/Omada |
| generic | HTTP | Any router with REST API |

## Backup & Restore

The CLI creates **pre-installation backups** for all supported vendors:
- **MikroTik**: Binary `.backup` + human-readable `.rsc` export (downloaded via SFTP)
- **Generic**: `/etc/config` tarball (downloaded via SFTP)

Backups are saved locally to `./backups/` with timestamped filenames. Run `wifi-connect-agent backup --router-ip=<ip>` to create a standalone backup.

## Switch-only setups

WiFi Connect requires a router/gateway device that can:
1. Run DHCP for the guest network
2. Serve a captive portal
3. Make outbound HTTPS calls to the API

Pure switches (L2 only) cannot run the WiFi Connect agent directly. You need a router in front of the switch. The router handles the captive portal; APs connected to the switch inherit the router's settings.

## AI Agent capabilities

The CLI is an AI agent companion that:
- Reads skill definitions from `agents/packages/<vendor>/`
- SSHs into your router (local network only, never over public internet)
- **Backs up your router config before making changes (with SFTP download)**
- **Generates authoritative bootstrap scripts from the API** (includes SSID discovery, auto-registration, agent deployment)
- Calls the WiFi Connect API with your API key
- Verifies the router is checking in

All communication is router → server (outbound HTTPS). The router never receives unsolicited inbound connections.