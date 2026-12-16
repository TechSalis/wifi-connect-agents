import { VENDOR_TYPES, isVendorType, type VendorType } from './base';
import { WifiConnectClient } from './client';
import { discoverRouters } from './discover';

const DEFAULT_API_BASE = 'https://wifi-connect-api-staging.techsalis-co.workers.dev';
import { SSHClient } from './ssh';
import { BackupManager } from './backup';
import { skillRegistry, loadAllSkills, type SkillInstaller, type ConfigField, type SkillMetadata } from './skills';
import * as readline from 'readline';
import { writeFileSync } from 'fs';

export interface InstallOptions {
  vendorType: VendorType;
  siteId: string;
  routerIp?: string;
  sshUsername?: string;
  sshPassword?: string;
  routerConfig?: Record<string, unknown>;
  sessionToken: string;
  apiBase?: string;
  autoBackup?: boolean;
  interactive?: boolean;
  setupDepth?: 'basic' | 'advanced';
}

export async function runCLI(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];

  // Load all skills on startup
  await loadAllSkills();

  switch (command) {
    case 'login':
      await cmdLogin(args.slice(1));
      break;
    case 'discover':
      await cmdDiscover(args.slice(1));
      break;
    case 'install':
      await cmdInstall(args.slice(1));
      break;
    case 'first-boot':
      await cmdFirstBoot(args.slice(1));
      break;
    case 'backup':
      await cmdBackup(args.slice(1));
      break;
    case 'verify':
      await cmdVerify(args.slice(1));
      break;
    case 'status':
      await cmdStatus(args.slice(1));
      break;
    case 'list-skills':
      await cmdListSkills();
      break;
    case 'run-stage':
      await cmdRunStage(args.slice(1));
      break;
    case 'help':
    case '--help':
    case '-h':
    default:
      printHelp();
  }
}

interface AuthArgs {
  sessionToken?: string;
  email?: string;
  password?: string;
}

function parseAuthArgs(args: string[]): AuthArgs {
  return {
    sessionToken: args.find((a) => a.startsWith('--session-token='))?.split('=')[1],
    email: args.find((a) => a.startsWith('--email='))?.split('=')[1],
    password: args.find((a) => a.startsWith('--password='))?.split('=')[1],
  };
}

function parseApiBase(args: string[]): string {
  return args.find((a) => a.startsWith('--api-base='))?.split('=')[1] ?? DEFAULT_API_BASE;
}

/**
 * Resolve a WiFi Connect session token in priority order:
 * --session-token flag, WIFI_CONNECT_SESSION_TOKEN env, then email/password
 * login via --email/--password flags, WIFI_CONNECT_EMAIL/PASSWORD env, or
 * interactive prompts (password masked, never stored to disk).
 */
async function resolveSessionToken(args: string[], apiBase: string, interactive: boolean): Promise<string> {
  const auth = parseAuthArgs(args);
  if (auth.sessionToken) return auth.sessionToken;
  if (process.env.WIFI_CONNECT_SESSION_TOKEN) return process.env.WIFI_CONNECT_SESSION_TOKEN;

  let email = auth.email ?? process.env.WIFI_CONNECT_EMAIL;
  let password = auth.password ?? process.env.WIFI_CONNECT_PASSWORD;
  if (!email || !password) {
    if (!interactive) {
      console.error('❌ No WiFi Connect credentials. Provide --email=<email> --password=<password>, set WIFI_CONNECT_EMAIL/WIFI_CONNECT_PASSWORD, or pass --session-token=<token>.');
      process.exit(1);
    }
    if (!email) email = (await ask('WiFi Connect email: ')).trim();
    if (!password) password = await askSecret('WiFi Connect password:');
  }

  const { sessionToken, user } = await WifiConnectClient.login(email, password, apiBase);
  console.log(`✅ Logged in as ${user.email_normalized} (${user.role})`);
  return sessionToken;
}

async function cmdLogin(args: string[]): Promise<void> {
  const apiBase = parseApiBase(args);
  const interactive = process.stdin.isTTY === true;
  try {
    const sessionToken = await resolveSessionToken(args, apiBase, interactive);
    const client = new WifiConnectClient(sessionToken, apiBase);
    const ok = await client.validateSession();
    if (!ok) {
      console.error('❌ Session validation failed');
      process.exit(1);
    }
    console.log('✅ Session valid. The CLI re-authenticates on each command (nothing is stored).');
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

async function cmdDiscover(args: string[]): Promise<void> {
  const network = args.find((a) => a.startsWith('--network='))?.split('=')[1];
  const vendorArg = args.find((a) => a.startsWith('--vendor-type='))?.split('=')[1];
  const vendorType = vendorArg && isVendorType(vendorArg) ? vendorArg : undefined;

  console.log(`🔍 Scanning ${network ?? 'local network'} for routers...`);
  const found = await discoverRouters({ vendorType, network });
  if (found.length === 0) {
    console.log('   No routers responded. Check: laptop plugged into the router LAN (same subnet),');
    console.log('   router powered on, and no firewall blocking the outbound probes.');
    console.log('   Factory MikroTik default is 192.168.88.1 — try: wifi-connect-agent discover --network=192.168.88.0/24');
    return;
  }

  console.log('');
  for (const r of found) {
    const hints = [
      r.vendorHint ? `vendor: ${r.vendorHint}` : null,
      r.sshBanner ? `ssh: ${r.sshBanner}` : null,
      r.httpServer ? `http: ${r.httpServer}` : null,
    ].filter(Boolean).join(' | ');
    console.log(`   ${r.ip.padEnd(16)} ports: ${r.ports.join(', ')}${hints ? `  (${hints})` : ''}`);
  }
  console.log('');
  const best = found[0];
  console.log(`Most likely router: ${best.ip}`);
  console.log(`Next: wifi-connect-agent install --vendor-type=${vendorType ?? '<vendor>'} --site-id=<id> --router-ip=${best.ip} --email=<your email>`);
  console.log('Or omit --router-ip and the installer will discover it automatically.');
}

async function cmdInstall(args: string[]): Promise<void> {
  const vendorTypeArg = args.find((a) => a.startsWith('--vendor-type='))?.split('=')[1];
  const vendorType: VendorType | undefined =
    vendorTypeArg && isVendorType(vendorTypeArg) ? vendorTypeArg : undefined;
  const siteId = args.find((a) => a.startsWith('--site-id='))?.split('=')[1];
  const routerIp = args.find((a) => a.startsWith('--router-ip='))?.split('=')[1];
  const sshUsername = args.find((a) => a.startsWith('--ssh-username='))?.split('=')[1];
  const sshPassword = args.find((a) => a.startsWith('--ssh-password='))?.split('=')[1];
  const apiBase = parseApiBase(args);
  const interactive = !args.includes('--non-interactive');
  const setupDepth = (args.find((a) => a.startsWith('--depth='))?.split('=')[1] as 'basic' | 'advanced') ?? 'basic';

  if (!vendorType) {
    console.error('❌ --vendor-type is required and must be one of:', VENDOR_TYPES.join(', '));
    process.exit(1);
  }
  if (!siteId) {
    console.error('❌ --site-id is required');
    process.exit(1);
  }

  const installer = skillRegistry.getInstaller(vendorType);
  const metadata = skillRegistry.getMetadata(vendorType);
  if (!installer) {
    console.error(`❌ No skill installer for vendor type: ${vendorType}`);
    console.log('   Available skills:', skillRegistry.getAll().map((s) => s.vendorType).join(', '));
    process.exit(1);
  }

  console.log('🤖 WiFi Connect AI Agent Companion');
  console.log('====================================\n');

  // Step 1: Log in with the owner's WiFi Connect account (session cookie auth)
  console.log('Step 1/7 — Logging in...');
  let sessionToken: string;
  try {
    sessionToken = await resolveSessionToken(args, apiBase, interactive);
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
  const client = new WifiConnectClient(sessionToken, apiBase);
  const valid = await client.validateSession();
  if (!valid) {
    console.error('❌ Session validation failed. Please check your credentials and try again.');
    process.exit(1);
  }
  console.log('✅ Logged in\n');

  // Step 2: Verify site exists
  console.log('Step 2/7 — Verifying site...');
  const sites = await client.listSites();
  const site = sites.find((s) => s.id === siteId);
  if (!site) {
    console.error(`❌ Site ${siteId} not found. Available sites:`);
    for (const s of sites) {
      console.log(`   - ${s.id} — ${s.name}`);
    }
    process.exit(1);
  }
  console.log(`✅ Site: ${site.name} (${site.id})\n`);

  // Step 3: Router IP (for SSH-based routers) — auto-discover when not given
  const managementMethod = metadata?.management_method ?? 'ssh';
  let optionsRouterIp = routerIp;
  if (managementMethod === 'ssh' || managementMethod === 'local') {
    console.log('Step 3/7 — Router detection...');
    if (!optionsRouterIp) {
      console.log('   No --router-ip given; scanning local network...');
      const found = await discoverRouters({ vendorType });
      if (found.length > 0) {
        console.log('   Found candidate router(s):');
        for (const r of found.slice(0, 5)) {
          console.log(`     ${r.ip}  ports: ${r.ports.join(', ')}${r.vendorHint ? `  (${r.vendorHint})` : ''}`);
        }
        const match = found.find((r) => r.vendorHint === vendorType) ?? found[0];
        if (interactive) {
          const ip = await ask(`Router IP [${match.ip}]: `);
          optionsRouterIp = ip.trim() || match.ip;
        } else if (match.vendorHint === vendorType || match.score >= 25) {
          optionsRouterIp = match.ip;
          console.log(`   Using discovered router: ${match.ip}`);
        } else {
          console.error(`❌ Could not confidently identify a ${vendorType} router (best: ${match.ip}). Pass --router-ip=<ip>.`);
          process.exit(1);
        }
      } else if (interactive) {
        const defaultIp = vendorType === 'mikrotik' ? '192.168.88.1' : '192.168.1.1';
        const ip = await ask(`Enter your router's local IP address [${defaultIp}]: `);
        optionsRouterIp = ip.trim() || defaultIp;
      } else if (vendorType === 'mikrotik') {
        // Installer falls back to printing the first-boot script when SSH
        // is unreachable (brand-new router with no IP yet).
        optionsRouterIp = '192.168.88.1';
        console.log('   No router found; will try default MikroTik address and fall back to first-boot script if unreachable.');
      } else {
        console.error('❌ No router discovered and --router-ip not given. Plug this machine into the router LAN or pass --router-ip=<ip>.');
        process.exit(1);
      }
    }
    console.log(`   Target router: ${optionsRouterIp}\n`);
  } else {
    console.log('Step 3/7 — Router detection (API-based, no IP needed)\n');
  }

  // Step 4: Credentials
  console.log('Step 4/7 — Credentials...');
  const credentialsRequired = metadata?.credentials_required ?? [];
  let optionsSshUsername = sshUsername;
  let optionsSshPassword = sshPassword;
  
  if (credentialsRequired.includes('ssh_username')) {
    if (!optionsSshUsername) {
      optionsSshUsername = await ask('SSH username (default: admin): ') || 'admin';
    }
  }
  if (credentialsRequired.includes('ssh_password')) {
    if (!optionsSshPassword && interactive) {
      optionsSshPassword = await askSecret('SSH password (leave blank if none): ');
    }
  }
  if (credentialsRequired.includes('controller_url')) {
    // Controller-based routers (Omada, UniFi, etc.)
    console.log('   Controller-based router detected — will prompt for controller details in config step');
  }
  if (credentialsRequired.includes('api_base_url') || credentialsRequired.includes('api_token')) {
    console.log('   API-based router detected — will prompt for API details in config step');
  }
  console.log('✅ Credentials collected\n');

  // Step 5: Configuration (from metadata.yaml config_fields)
  console.log('Step 5/7 — Configuration...');
  const routerConfig = await collectConfigFields(metadata, vendorType, interactive, setupDepth, args);
  console.log('✅ Configuration collected\n');

  // Step 6: Install via skill
  console.log(`Step 6/7 — Installing via ${metadata?.name ?? vendorType} skill...`);
  const result = await installer.install({
    vendorType,
    siteId,
    routerIp: optionsRouterIp,
    sshUsername: optionsSshUsername,
    sshPassword: optionsSshPassword,
    routerConfig,
    sessionToken,
    apiBase,
    autoBackup: true,
    interactive,
  });
  if (!result.success) {
    console.error('❌ Installation failed:');
    for (const err of result.errors) {
      console.log(`   - ${err}`);
    }
    process.exit(1);
  }
  if (result.backupFile) {
    console.log(`   📦 Backup: ${result.backupFile}`);
  }
  for (const warn of result.warnings) {
    console.log(`   ⚠️  ${warn}`);
  }
  console.log('✅ Installation complete\n');

  // Step 7: Verify
  console.log('Step 7/7 — Verifying check-in...');
  console.log('   Wait ~60 seconds for the router to check in, then run:');
  console.log(`   wifi-connect-agent verify --site-id=${siteId} --email=<your WiFi Connect email>`);
  console.log('');
  console.log('🎉 Done! Your router is now managed by WiFi Connect.');
}

async function collectConfigFields(
  metadata: SkillMetadata | undefined,
  vendorType: VendorType,
  interactive: boolean,
  setupDepth: 'basic' | 'advanced',
  cliArgs: string[]
): Promise<Record<string, unknown>> {
  const config: Record<string, unknown> = {};
  const fields = metadata?.config_fields ?? [];
  
  // Filter fields based on setup depth
  const fieldsToPrompt = fields.filter((f) => {
    if (setupDepth === 'basic' && f.advanced) return false;
    return true;
  });

  if (fieldsToPrompt.length === 0) {
    console.log('   No configuration fields required for this router type');
    return config;
  }

  console.log(`   Setup depth: ${setupDepth} (use --depth=advanced for all options)`);
  
  for (const field of fieldsToPrompt) {
    // Check if provided via CLI flag (--field-name=value)
    const cliValue = cliArgs.find((a) => a.startsWith(`--${field.name}=`))?.split('=')[1];
    if (cliValue !== undefined) {
      config[field.name] = parseFieldValue(field, cliValue);
      continue;
    }

    if (interactive) {
      const defaultStr = field.default !== undefined ? ` [${field.default}]` : '';
      const prompt = `${field.label}${field.description ? ` (${field.description})` : ''}${defaultStr}: `;
      
      let value: string;
      if (field.type === 'password') {
        value = await askSecret(prompt);
      } else if (field.type === 'select' && field.options) {
        console.log(`   ${field.label}:`);
        field.options.forEach((opt, i) => console.log(`     ${i + 1}. ${opt}`));
        const choice = await ask(`Select option [1-${field.options.length}]${defaultStr}: `);
        const idx = choice ? parseInt(choice, 10) - 1 : (field.default as number ?? 0);
        value = field.options[Math.max(0, Math.min(idx, field.options.length - 1))] ?? '';
      } else if (field.type === 'multiselect' && field.options) {
        console.log(`   ${field.label} (comma-separated numbers):`);
        field.options.forEach((opt, i) => console.log(`     ${i + 1}. ${opt}`));
        const choice = await ask(`Select options [1-${field.options.length}]${defaultStr}: `);
        if (choice) {
          const indices = choice.split(',').map(c => parseInt(c.trim(), 10) - 1).filter(i => i >= 0 && i < field.options!.length);
          value = indices.map(i => field.options![i]).join(',');
        } else {
          const defaultIndices = (field.default as string ?? '').split(',').map(s => s.trim()).filter(Boolean);
          value = defaultIndices.join(',');
        }
      } else if (field.type === 'boolean') {
        const choice = await ask(`${prompt} (y/n) `);
        value = choice.toLowerCase().startsWith('y') ? 'true' : 'false';
      } else {
        value = await ask(prompt);
      }
      
      config[field.name] = value === '' && field.default !== undefined ? field.default : parseFieldValue(field, value);
    } else if (field.default !== undefined) {
      // Non-interactive: use defaults
      config[field.name] = field.default;
    } else if (field.required) {
      console.error(`❌ --${field.name} is required in non-interactive mode`);
      process.exit(1);
    }
  }

  return config;
}

function parseFieldValue(field: ConfigField, value: string): unknown {
  switch (field.type) {
    case 'number':
      return parseFloat(value);
    case 'boolean':
      return value.toLowerCase() === 'true' || value === '1' || value.toLowerCase() === 'yes';
    case 'select':
    case 'multiselect':
      return value;
    default:
      return value;
  }
}

/**
 * Fetch the API-generated first-boot script for a brand-new/unconfigured
 * router (no IP yet) and save it for manual application. The CLI cannot
 * apply this script itself — an unconfigured MikroTik is reachable only via
 * Winbox MAC-connect — but it removes the copy/paste round-trip through the
 * owner UI. First-boot runs BEFORE bootstrap: it only prepares the LAN
 * (bridge, DHCP, SSH) and reboots; run `install` afterwards for bootstrap.
 */
async function cmdFirstBoot(args: string[]): Promise<void> {
  const vendorArg = args.find((a) => a.startsWith('--vendor-type='))?.split('=')[1];
  const vendorType: VendorType =
    vendorArg && isVendorType(vendorArg) ? vendorArg : 'mikrotik';
  const siteId = args.find((a) => a.startsWith('--site-id='))?.split('=')[1];
  const nickname =
    args.find((a) => a.startsWith('--nickname='))?.split('=')[1] ?? `First-boot ${vendorType}`;
  const registrationTokenFlag =
    args.find((a) => a.startsWith('--registration-token='))?.split('=')[1];
  const outPath =
    args.find((a) => a.startsWith('--out='))?.split('=')[1] ?? 'wifi-connect-firstboot.rsc';
  const apiBase = parseApiBase(args);
  const interactive = !args.includes('--non-interactive');

  if (vendorArg && !isVendorType(vendorArg)) {
    console.error('❌ --vendor-type must be one of:', VENDOR_TYPES.join(', '));
    process.exit(1);
  }
  if (vendorType !== 'mikrotik') {
    console.error(
      '❌ First-boot scripts are MikroTik-only (brand-new router with no IP yet). ' +
        'For other vendors run `install` — controllers adopt/configure the router directly.'
    );
    process.exit(1);
  }
  if (!siteId && !registrationTokenFlag) {
    console.error('❌ --site-id is required (or pass --registration-token=<token> to reuse an existing token)');
    process.exit(1);
  }

  console.log('Step 1/3 — Logging in...');
  let sessionToken: string;
  try {
    sessionToken = await resolveSessionToken(args, apiBase, interactive);
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
  const client = new WifiConnectClient(sessionToken, apiBase);
  if (!(await client.validateSession())) {
    console.error('❌ Session validation failed. Please check your credentials and try again.');
    process.exit(1);
  }
  console.log('✅ Logged in\n');

  console.log('Step 2/3 — Configuration...');
  const metadata = skillRegistry.getMetadata(vendorType);
  // First-boot only generates a script; SSH/controller credentials are not
  // needed here (they matter for `install`), so don't prompt for them.
  const scriptMetadata = metadata
    ? {
        ...metadata,
        config_fields: metadata.config_fields?.filter(
          (f) => !['ssh_username', 'ssh_password', 'ssh_key'].includes(f.name)
        ),
      }
    : undefined;
  const collected = await collectConfigFields(scriptMetadata, vendorType, interactive, 'basic', args);
  const routerConfig = {
    mgmt_subnet: collected.mgmt_subnet,
    guest_subnet: collected.guest_subnet,
    mgmt_vlan: collected.mgmt_vlan,
    guest_vlan: collected.guest_vlan,
    hotspot_dns_name: collected.hotspot_dns_name,
    wlan_ssid: collected.wlan_ssid,
  };
  console.log('✅ Configuration collected\n');

  console.log('Step 3/3 — Fetching first-boot script...');
  let registrationToken = registrationTokenFlag;
  if (!registrationToken) {
    const created = await client.createRegistrationToken(siteId as string, vendorType, nickname);
    registrationToken = created.registration_token;
    console.log(`✅ Registration token created (expires ${created.expires_at ?? 'see owner UI'})`);
  }
  const script = await client.generateFirstBootScript(
    siteId ?? '',
    vendorType,
    registrationToken,
    routerConfig,
    nickname
  );

  if (outPath === '-') {
    console.log(script);
    return;
  }
  writeFileSync(outPath, script);
  console.log(`✅ First-boot script saved to ${outPath}\n`);
  console.log('Apply it to the unconfigured router by hand:');
  console.log('  1. Connect laptop to any LAN port on the router');
  console.log('  2. MikroTik: Winbox → Neighbors → double-click router by MAC address (no WinBox? download it free from https://mikrotik.com/download/winbox)');
  console.log('  3. System → Scripts → Add → Name: wifi-connect-firstboot (paste/import the saved file)');
  console.log('  4. Run: /system script run wifi-connect-firstboot');
  console.log('  5. Router reboots and serves DHCP (MikroTik default 192.168.88.1)');
  console.log('  6. Then bootstrap over SSH:');
  console.log(`     wifi-connect-agent install --vendor-type=${vendorType} --site-id=${siteId ?? '<site-id>'} --router-ip=192.168.88.1 --email=<your email>`);
}

async function cmdBackup(args: string[]): Promise<void> {
  const routerIp = args.find((a) => a.startsWith('--router-ip='))?.split('=')[1];
  const sshUsername = args.find((a) => a.startsWith('--ssh-username='))?.split('=')[1];
  const sshPassword = args.find((a) => a.startsWith('--ssh-password='))?.split('=')[1];

  if (!routerIp) {
    console.error('Usage: wifi-connect-agent backup --router-ip=<ip> [--ssh-username=<user>] [--ssh-password=<pass>]');
    process.exit(1);
  }

  const ssh = new SSHClient();
  const backup = new BackupManager(ssh);
  await backup.create(routerIp, sshUsername ?? 'admin', sshPassword);
}

async function cmdVerify(args: string[]): Promise<void> {
  const siteId = args.find((a) => a.startsWith('--site-id='))?.split('=')[1];
  const apiBase = parseApiBase(args);

  if (!siteId) {
    console.error('Usage: wifi-connect-agent verify --site-id=<id> [--email=<email>] [--api-base=<url>]');
    process.exit(1);
  }

  const sessionToken = await resolveSessionToken(args, apiBase, process.stdin.isTTY === true);
  const client = new WifiConnectClient(sessionToken, apiBase);
  const routers = await client.listRouters(siteId);
  if (routers.length === 0) {
    console.log(`No routers registered for site ${siteId} yet.`);
    return;
  }
  for (const router of routers) {
    console.log(`${router.nickname} (${router.id}) — ${router.status} — last seen: ${router.last_seen_at ?? 'never'}`);
  }
}

async function cmdStatus(args?: string[]): Promise<void> {
  const apiBase = parseApiBase(args ?? []);
  const client = new WifiConnectClient(undefined, apiBase);
  const health = await client.getHealth();
  console.log(`API: ${health.status}`);
  console.log(`Database: ${health.checks?.database ?? 'unknown'}`);
  console.log(`Version: ${health.version ?? 'unknown'}`);
}

async function cmdListSkills(): Promise<void> {
  const skills = skillRegistry.getAll();
  console.log('Available WiFi Connect skills:');
  for (const skill of skills) {
    const meta = skillRegistry.getMetadata(skill.vendorType);
    console.log(`  ${skill.vendorType.padEnd(15)} — ${meta?.name ?? skill.displayName}`);
    console.log(`    Management: ${meta?.management_method ?? 'unknown'} | AP: ${meta?.supports_ap ?? 'unknown'} | VLAN: ${meta?.supports_vlans ?? 'unknown'} | Captive Portal: ${meta?.supports_captive_portal ?? 'unknown'}`);
    if (meta?.config_fields) {
      const basicCount = meta.config_fields.filter(f => !f.advanced).length;
      const advancedCount = meta.config_fields.filter(f => f.advanced).length;
      console.log(`    Config fields: ${basicCount} basic, ${advancedCount} advanced`);
    }
  }
}

async function cmdRunStage(args: string[]): Promise<void> {
  const vendorTypeArg = args.find((a) => a.startsWith('--vendor-type='))?.split('=')[1];
  const vendorType: VendorType | undefined =
    vendorTypeArg && isVendorType(vendorTypeArg) ? vendorTypeArg : undefined;
  const siteId = args.find((a) => a.startsWith('--site-id='))?.split('=')[1];
  const stage = args.find((a) => a.startsWith('--stage='))?.split('=')[1] as 'onboarding' | 'configuration' | 'operations' | 'recovery';

  if (!vendorType || !siteId || !stage) {
    console.error('Usage: wifi-connect-agent run-stage --vendor-type=<type> --site-id=<id> --stage=<onboarding|configuration|operations|recovery> [--router-ip=<ip>] [--ssh-username=<user>] [--ssh-password=<pass>] [--api-base=<url>]');
    process.exit(1);
  }

  const validStages = ['onboarding', 'configuration', 'operations', 'recovery'];
  if (!validStages.includes(stage)) {
    console.error(`❌ Invalid stage: ${stage}. Valid stages: ${validStages.join(', ')}`);
    process.exit(1);
  }

  const meta = skillRegistry.getMetadata(vendorType);
  if (!meta) {
    console.error(`❌ No metadata found for vendor type: ${vendorType}`);
    process.exit(1);
  }

  const commandsForStage = Object.entries(meta.command_stages ?? {})
    .filter(([, s]) => s === stage)
    .map(([cmd]) => cmd);

  if (commandsForStage.length === 0) {
    console.log(`ℹ️  No commands defined for stage "${stage}" in ${vendorType} skill`);
    return;
  }

  console.log(`🚀 Running ${stage} stage for ${meta.name}...`);
  console.log(`   Commands: ${commandsForStage.join(', ')}`);
  console.log('');
  console.log('For SSH-based routers (mikrotik) this stage runs over SSH; controller-based');
  console.log('routers (omada, unifi, tp-link) run against their controller APIs.');
  console.log('Use the install command for full automated setup (backup + bootstrap + verify).');
}

function printHelp(): void {
  console.log(`
WiFi Connect AI Agent — v1.0.0

Authentication: log in with your WiFi Connect owner email/password (same as
the web app). Provide --email=<email> (password is prompted securely), set
WIFI_CONNECT_EMAIL/WIFI_CONNECT_PASSWORD, or pass --session-token=<token>.
Nothing is stored to disk. MANUAL setup (owner UI generated code + scripts)
works without this CLI — the CLI just automates backup, token creation,
first-boot script fetch, script install over SSH, and verification.

Usage: wifi-connect-agent <command> [options]

Commands:
  login         Validate your WiFi Connect login
  discover      Scan local network for routers (finds router IP automatically)
  install       Install WiFi Connect on a router (AI-guided; SSH bootstrap, first-boot fallback script if unreachable)
  first-boot    Fetch the first-boot script for a brand-new router (saved to a file; apply via Winbox MAC-connect)
  backup        Back up router configuration before changes
  verify        Check router status for a site
  status        Check WiFi Connect API health (no login needed)
  list-skills   List all available router skills
  run-stage     Run a specific lifecycle stage (onboarding|configuration|operations|recovery)

Examples:
  wifi-connect-agent login --email=owner@example.com
  wifi-connect-agent discover
  wifi-connect-agent discover --network=192.168.88.0/24
  wifi-connect-agent install --vendor-type=mikrotik --site-id=<site-id> --email=owner@example.com
  wifi-connect-agent install --vendor-type=mikrotik --site-id=<site-id> --router-ip=192.168.88.1 --email=owner@example.com
  wifi-connect-agent install --vendor-type=mikrotik --site-id=<site-id> --depth=advanced --mgmt-vlan=10 --guest-vlan=20 --email=owner@example.com
  wifi-connect-agent first-boot --vendor-type=mikrotik --site-id=<site-id> --email=owner@example.com
  wifi-connect-agent first-boot --vendor-type=mikrotik --site-id=<site-id> --out=- --email=owner@example.com
  wifi-connect-agent run-stage --vendor-type=mikrotik --site-id=<site-id> --stage=recovery
  wifi-connect-agent verify --site-id=<site-id> --email=owner@example.com
  wifi-connect-agent list-skills

Vendor types: ${VENDOR_TYPES.join(', ')}

Install options:
  --depth=basic|advanced    Setup depth (default: basic). Advanced shows all config fields.
  --non-interactive         Run without prompts (requires all required flags/credentials)
  --router-ip=<ip>          Router IP (optional: auto-discovered on the local network when omitted)
  --ssh-username=<user>     SSH username
  --ssh-password=<pass>     SSH password
  --email=<email>           WiFi Connect account email (password prompted securely)
  --password=<password>     WiFi Connect account password (prefer the prompt or env var)
  --session-token=<token>   Existing wifi_connect_session cookie value
  --api-base=<url>          API base URL
  --<config-field>=<value>  Any config field from metadata.yaml (e.g., --mgmt-vlan=10)

First-boot options:
  --vendor-type=<type>      Router vendor (default: mikrotik)
  --site-id=<id>            Site ID (required unless --registration-token is given)
  --nickname=<name>         Router nickname (default: "First-boot <vendor-type>")
  --registration-token=<t>  Reuse an existing registration token instead of creating one
  --out=<file>              Output file (default: wifi-connect-firstboot.rsc; "-": print to stdout)
`);
}

function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(question, (answer: string) => {
      rl.close();
      resolve(answer);
    });
  });
}

function askSecret(question: string): Promise<string> {
  // Masked prompt on TTYs (raw mode, no echo); falls back to plain readline
  // when stdin is piped.
  if (!process.stdin.isTTY) {
    return ask(question);
  }
  process.stdout.write(question + ' ');
  return new Promise((resolve) => {
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    let value = '';
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
    };
    const onData = (buf: Buffer) => {
      for (const ch of buf.toString('utf8')) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\x03') {
          cleanup();
          process.exit(130);
        }
        if (ch === '\x7f' || ch === '\b') {
          value = value.slice(0, -1);
        } else {
          value += ch;
        }
      }
    };
    stdin.on('data', onData);
  });
}
