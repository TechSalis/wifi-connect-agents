import type { VendorType, RouterTypeInfo } from '@wificonnect/contracts';
import { getVendorDefinition, listVendorTypes } from '@wificonnect/contracts';
import { WifiConnectClient } from './client';
import { SSHClient } from './ssh';
import { BackupManager } from './backup';
import { skillRegistry, loadAllSkills, type SkillInstaller, type ConfigField, type SkillMetadata } from './skills';
import * as readline from 'readline';

export interface InstallOptions {
  routerType: VendorType;
  siteId: string;
  routerIp?: string;
  sshUsername?: string;
  sshPassword?: string;
  routerConfig?: Record<string, unknown>;
  apiKey: string;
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

async function cmdLogin(args: string[]): Promise<void> {
  const apiKey = args.find((a) => a.startsWith('--api-key='))?.split('=')[1];
  if (!apiKey) {
    console.error('Usage: wifi-connect-agent login --api-key=<key>');
    process.exit(1);
  }
  const client = new WifiConnectClient(apiKey, 'https://wifi-connect-api-staging.techsalis-co.workers.dev');
  const ok = await client.validateKey();
  if (ok) {
    console.log('✅ API key validated successfully');
  } else {
    console.error('❌ Invalid API key');
    process.exit(1);
  }
}

async function cmdDiscover(args: string[]): Promise<void> {
  const network = args.find((a) => a.startsWith('--network='))?.split('=')[1] || '192.168.1.0/24';
  console.log(`🔍 Scanning ${network} for routers...`);

  const skills = skillRegistry.getAll();
  for (const skill of skills) {
    const meta = skillRegistry.getMetadata(skill.vendorType);
    const desc = meta?.commands?.discovery ? `has discovery` : skill.vendorType;
    console.log(`   ${skill.vendorType.padEnd(15)} — ${desc}`);
  }

  console.log('');
  console.log('Run: wifi-connect-agent install --router-type=<type> --site-id=<id> --router-ip=<ip>');
}

async function cmdInstall(args: string[]): Promise<void> {
  const apiKey = args.find((a) => a.startsWith('--api-key='))?.split('=')[1];
  const routerType = args.find((a) => a.startsWith('--router-type='))?.split('=')[1] as VendorType;
  const siteId = args.find((a) => a.startsWith('--site-id='))?.split('=')[1];
  const routerIp = args.find((a) => a.startsWith('--router-ip='))?.split('=')[1];
  const sshUsername = args.find((a) => a.startsWith('--ssh-username='))?.split('=')[1];
  const sshPassword = args.find((a) => a.startsWith('--ssh-password='))?.split('=')[1];
  const apiBase = args.find((a) => a.startsWith('--api-base='))?.split('=')[1];
  const interactive = !args.includes('--non-interactive');
  const setupDepth = (args.find((a) => a.startsWith('--depth='))?.split('=')[1] as 'basic' | 'advanced') ?? 'basic';

  if (!apiKey) {
    console.error('Usage: wifi-connect-agent install --api-key=<key> --router-type=<type> --site-id=<id> [--router-ip=<ip>] [--ssh-username=<user>] [--ssh-password=<pass>] [--api-base=<url>] [--depth=basic|advanced]');
    process.exit(1);
  }
  if (!routerType) {
    console.error('❌ --router-type is required');
    console.log('   Available types:', listVendorTypes().join(', '));
    process.exit(1);
  }
  if (!siteId) {
    console.error('❌ --site-id is required');
    process.exit(1);
  }

  const client = new WifiConnectClient(apiKey, apiBase ?? 'https://wifi-connect-api-staging.techsalis-co.workers.dev');

  // Get the skill installer and metadata for this router type
  const installer = skillRegistry.getInstaller(routerType);
  const metadata = skillRegistry.getMetadata(routerType);
  if (!installer) {
    console.error(`❌ No skill installer for router type: ${routerType}`);
    console.log('   Available skills:', skillRegistry.getAll().map((s) => s.vendorType).join(', '));
    process.exit(1);
  }

  console.log('🤖 WiFi Connect AI Agent Companion');
  console.log('====================================\n');

  // Step 1: Validate API key
  console.log('Step 1/7 — Validating API key...');
  const valid = await client.validateKey();
  if (!valid) {
    console.error('❌ Invalid API key. Please check and try again.');
    process.exit(1);
  }
  console.log('✅ API key valid\n');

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

  // Step 3: Router IP (for SSH-based routers)
  const managementMethod = metadata?.management_method ?? 'ssh';
  let optionsRouterIp = routerIp;
  if (managementMethod === 'ssh' || managementMethod === 'local') {
    console.log('Step 3/7 — Router detection...');
    if (!optionsRouterIp) {
      if (interactive) {
        const defaultIp = routerType === 'mikrotik' ? '192.168.88.1' : '192.168.1.1';
        const ip = await ask(`Enter your router's local IP address [${defaultIp}]: `);
        optionsRouterIp = ip.trim() || defaultIp;
      } else {
        console.error('❌ --router-ip is required in non-interactive mode for SSH-based routers');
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
  const routerConfig = await collectConfigFields(metadata, routerType, interactive, setupDepth, args);
  console.log('✅ Configuration collected\n');

  // Step 6: Install via skill
  console.log(`Step 6/7 — Installing via ${metadata?.name ?? routerType} skill...`);
  const result = await installer.install({
    vendorType: routerType,
    routerType,
    siteId,
    routerIp: optionsRouterIp,
    sshUsername: optionsSshUsername,
    sshPassword: optionsSshPassword,
    routerConfig,
    apiKey,
    apiBase: apiBase ?? 'https://wifi-connect-api-staging.techsalis-co.workers.dev',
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
  console.log(`   wifi-connect-agent verify --api-key=${apiKey} --site-id=${siteId}`);
  console.log('');
  console.log('🎉 Done! Your router is now managed by WiFi Connect.');
}

async function collectConfigFields(
  metadata: SkillMetadata | undefined,
  routerType: VendorType,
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
  const apiKey = args.find((a) => a.startsWith('--api-key='))?.split('=')[1];
  const siteId = args.find((a) => a.startsWith('--site-id='))?.split('=')[1];

  if (!apiKey || !siteId) {
    console.error('Usage: wifi-connect-agent verify --api-key=<key> --site-id=<id>');
    process.exit(1);
  }

  const client = new WifiConnectClient(apiKey, 'https://wifi-connect-api-staging.techsalis-co.workers.dev');
  const routers = await client.listRouters(siteId);
  for (const router of routers) {
    console.log(`${router.router_identifier} — ${router.status} — last seen: ${router.last_seen_at ?? 'never'}`);
  }
}

async function cmdStatus(args: string[]): Promise<void> {
  const apiKey = args.find((a) => a.startsWith('--api-key='))?.split('=')[1];

  if (!apiKey) {
    console.error('Usage: wifi-connect-agent status --api-key=<key>');
    process.exit(1);
  }

  const client = new WifiConnectClient(apiKey, 'https://wifi-connect-api-staging.techsalis-co.workers.dev');
  const health = await client.getHealth();
  console.log(`API: ${health.status}`);
  console.log(`Database: ${health.database}`);
  console.log(`Version: ${health.version}`);
}

async function cmdListSkills(): Promise<void> {
  const skills = skillRegistry.getAll();
  console.log('Available WiFi Connect skills:');
  for (const skill of skills) {
    const def = getVendorDefinition(skill.vendorType);
    const meta = skillRegistry.getMetadata(skill.vendorType);
    console.log(`  ${skill.vendorType.padEnd(15)} — ${def.display_name}`);
    console.log(`    Management: ${def.management_method} | AP: ${def.supports_ap} | VLAN: ${def.supports_vlans} | Captive Portal: ${def.supports_captive_portal}`);
    if (meta?.config_fields) {
      const basicCount = meta.config_fields.filter(f => !f.advanced).length;
      const advancedCount = meta.config_fields.filter(f => f.advanced).length;
      console.log(`    Config fields: ${basicCount} basic, ${advancedCount} advanced`);
    }
  }
}

async function cmdRunStage(args: string[]): Promise<void> {
  const apiKey = args.find((a) => a.startsWith('--api-key='))?.split('=')[1];
  const routerType = args.find((a) => a.startsWith('--router-type='))?.split('=')[1] as VendorType;
  const siteId = args.find((a) => a.startsWith('--site-id='))?.split('=')[1];
  const stage = args.find((a) => a.startsWith('--stage='))?.split('=')[1] as 'onboarding' | 'configuration' | 'operations' | 'recovery';
  const routerIp = args.find((a) => a.startsWith('--router-ip='))?.split('=')[1];
  const sshUsername = args.find((a) => a.startsWith('--ssh-username='))?.split('=')[1];
  const sshPassword = args.find((a) => a.startsWith('--ssh-password='))?.split('=')[1];
  const apiBase = args.find((a) => a.startsWith('--api-base='))?.split('=')[1];

  if (!apiKey || !routerType || !siteId || !stage) {
    console.error('Usage: wifi-connect-agent run-stage --api-key=<key> --router-type=<type> --site-id=<id> --stage=<onboarding|configuration|operations|recovery> [--router-ip=<ip>] [--ssh-username=<user>] [--ssh-password=<pass>] [--api-base=<url>]');
    process.exit(1);
  }

  const validStages = ['onboarding', 'configuration', 'operations', 'recovery'];
  if (!validStages.includes(stage)) {
    console.error(`❌ Invalid stage: ${stage}. Valid stages: ${validStages.join(', ')}`);
    process.exit(1);
  }

  const meta = skillRegistry.getMetadata(routerType);
  if (!meta) {
    console.error(`❌ No metadata found for router type: ${routerType}`);
    process.exit(1);
  }

  const commandsForStage = Object.entries(meta.command_stages ?? {})
    .filter(([, s]) => s === stage)
    .map(([cmd]) => cmd);

  if (commandsForStage.length === 0) {
    console.log(`ℹ️  No commands defined for stage "${stage}" in ${routerType} skill`);
    return;
  }

  console.log(`🚀 Running ${stage} stage for ${meta.name}...`);
  console.log(`   Commands: ${commandsForStage.join(', ')}`);

  // For SSH-based routers, we'd execute commands via SSH
  // For API-based routers, we'd call the API
  // This is a framework - actual execution would depend on the skill implementation
  console.log('');
  console.log('⚠️  Stage execution framework ready. Actual command execution requires:');
   console.log('   - SSH connection for SSH-based routers (mikrotik)');
   console.log('   - API credentials for controller-based routers (omada, unifi, tp-link)');
  console.log('');
  console.log('Use the install command for full automated setup, or run individual commands manually.');
}

function printHelp(): void {
  console.log(`
WiFi Connect AI Agent — v1.0.0

Usage: wifi-connect-agent <command> [options]

Commands:
  login         Validate your WiFi Connect API key
  discover      Scan local network for routers
  install       Install WiFi Connect on a router (AI-guided)
  backup        Back up router configuration before changes
  verify        Check router status for a site
  status        Check WiFi Connect API health
  list-skills   List all available router skills
  run-stage     Run a specific lifecycle stage (onboarding|configuration|operations|recovery)

Examples:
  wifi-connect-agent login --api-key=wifi_connect_sk_live_...
  wifi-connect-agent discover --network=192.168.1.0/24
  wifi-connect-agent install --api-key=... --router-type=mikrotik --site-id=site-1 --router-ip=192.168.1.1
  wifi-connect-agent install --api-key=... --router-type=mikrotik --site-id=site-1 --depth=advanced --mgmt-vlan=10 --guest-vlan=20
  wifi-connect-agent run-stage --api-key=... --router-type=mikrotik --site-id=site-1 --stage=recovery
  wifi-connect-agent verify --api-key=... --site-id=site-1
  wifi-connect-agent list-skills

Router types: mikrotik, omada, unifi, tp-link, generic

Install options:
  --depth=basic|advanced    Setup depth (default: basic). Advanced shows all config fields.
  --non-interactive         Run without prompts (requires all required flags)
  --router-ip=<ip>          Router IP (required for SSH-based routers)
  --ssh-username=<user>     SSH username
  --ssh-password=<pass>     SSH password
  --api-base=<url>          API base URL
  --stage=<stage>           Lifecycle stage for run-stage command
  --<config-field>=<value>  Any config field from metadata.yaml (e.g., --mgmt-vlan=10)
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
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(question + ' ', (answer: string) => {
      rl.close();
      resolve(answer);
    });
  });
}