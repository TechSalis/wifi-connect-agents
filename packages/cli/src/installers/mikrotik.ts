import { BaseRouterInstaller, InstallContext, InstallResult } from '../base';
import type { VendorType } from '../base';
import { SSHClient } from '../ssh';
import { BackupManager } from '../backup';

export class MikroTikInstaller extends BaseRouterInstaller {
  displayName = 'MikroTik RouterOS';
  constructor() {
    super('mikrotik');
  }

  async install(ctx: InstallContext): Promise<InstallResult> {
    const errors: string[] = [];
    const warnings: string[] = [];
    const ssh = new SSHClient();

    try {
      console.log(`🔗 Connecting to ${ctx.routerIp ?? '192.168.88.1'} via SSH...`);
      await ssh.connect(ctx.routerIp ?? '192.168.88.1', ctx.sshUsername ?? 'admin', ctx.sshPassword);

      if (ctx.autoBackup) {
        console.log('📦 Creating backup...');
        const backup = new BackupManager(ssh);
        const result = await backup.create(ctx.routerIp ?? '192.168.88.1', ctx.sshUsername ?? 'admin', ctx.sshPassword, 'mikrotik');
        if (result.localPath) {
          warnings.push(`Backup downloaded to: ${result.localPath}`);
        } else if (result.remotePath) {
          warnings.push(`Backup created on router: ${result.remotePath} (download manually if needed)`);
        }
        for (const w of result.warnings) warnings.push(w);
      }

      // Get the registration token from the API
      console.log('🔐 Creating registration token...');
      const client = new (require('../client').WifiConnectClient)(ctx.sessionToken, ctx.apiBase);
      const { registration_token: registrationToken } = await client.createRegistrationToken(ctx.siteId, ctx.vendorType, `MikroTik ${ctx.routerIp}`);

      // Generate the authoritative bootstrap script from the API
      console.log('📜 Generating bootstrap script from API...');
      const routerConfig = {
        mgmt_subnet: ctx.routerConfig?.mgmt_subnet,
        guest_subnet: ctx.routerConfig?.guest_subnet,
        mgmt_vlan: ctx.routerConfig?.mgmt_vlan,
        guest_vlan: ctx.routerConfig?.guest_vlan,
        hotspot_dns_name: ctx.routerConfig?.hotspot_dns_name,
        wlan_ssid: ctx.routerConfig?.wlan_ssid,
      };
      const script = await client.generateBootstrapScript(ctx.siteId, ctx.vendorType, registrationToken, routerConfig);

      console.log('⚙️  Importing script into router...');
      await ssh.putString(script, '/wifi-connect-bootstrap.rsc');
      await ssh.runCommand('/system script add name=wifi-connect-bootstrap source=[/file get [find name=wifi-connect-bootstrap.rsc] contents]');
      await ssh.runCommand('/system scheduler add name=wifi-connect-bootstrap-run interval=10s start-time=startup on-event="/system script run wifi-connect-bootstrap"');

      console.log('✅ MikroTik bootstrap script installed. The router will now register itself and download the agent.');
      return {
        success: true,
        backupFile: ctx.autoBackup ? 'wificonnect-preinstall.backup' : undefined,
        errors,
        warnings,
      };
    } catch (err) {
      const sshErr = err instanceof Error ? err.message : String(err);

      // SSH failed (likely a brand-new router with no IP yet). The CLI
      // cannot MAC-connect, so hand the user the one-step WinBox import:
      // the single setup script prepares LAN+SSH itself, then registers.
      console.log(`⚠️  SSH connection failed: ${sshErr}`);
      console.log('');
      console.log('This router cannot be reached over SSH yet. If it is brand-new (no IP address):');
      console.log('  1. Connect laptop to any LAN port on the router');
      console.log('  2. Open WinBox -> Neighbors -> double-click router by MAC address (no WinBox: https://mikrotik.com/download/winbox)');
      console.log('  3. In the owner app: Routers -> Register router -> MikroTik -> download the setup .rsc file');
      console.log('  4. WinBox -> Files: drag wifi-connect-setup.rsc onto the router');
      console.log('  5. Terminal: /import wifi-connect-setup.rsc  (prepares LAN+SSH, waits for internet, registers, installs agent)');
      console.log('  6. Afterwards verify with: wifi-connect-agent verify --site-id=<site-id> --email=<your email>');

      errors.push(`SSH failed: ${sshErr}`);
      return { success: false, errors, warnings };
    } finally {
      await ssh.disconnect();
    }
  }
}