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

      // FALLBACK: SSH failed (likely new/unconfigured router with no IP).
      // Generate first-boot script for Winbox MAC-connect setup.
      console.log(`⚠️  SSH connection failed: ${sshErr}`);
      console.log('');
      console.log('🔄 Falling back to first-boot (MAC-connect) path...');

      try {
        const client = new (require('../client').WifiConnectClient)(ctx.sessionToken, ctx.apiBase);
        const { registration_token: registrationToken } = await client.createRegistrationToken(ctx.siteId, ctx.vendorType, `MikroTik ${ctx.routerIp ?? 'unconfigured'}`);

        const routerConfig = {
          mgmt_subnet: ctx.routerConfig?.mgmt_subnet,
          guest_subnet: ctx.routerConfig?.guest_subnet,
          mgmt_vlan: ctx.routerConfig?.mgmt_vlan,
          guest_vlan: ctx.routerConfig?.guest_vlan,
          hotspot_dns_name: ctx.routerConfig?.hotspot_dns_name,
          wlan_ssid: ctx.routerConfig?.wlan_ssid,
        };
        const firstBootScript = await client.generateFirstBootScript(ctx.siteId, ctx.vendorType, registrationToken, routerConfig);

        console.log('');
        console.log('=== FIRST-BOOT SCRIPT (run via Winbox MAC-connect) ===');
        console.log('');
        console.log(firstBootScript);
        console.log('');
        console.log('=== END FIRST-BOOT SCRIPT ===');
        console.log('');
        console.log('INSTRUCTIONS:');
        console.log('  1. Connect laptop to any LAN port (ether2-ether5) on the router');
        console.log('  2. Open Winbox -> Neighbors tab -> double-click router by MAC address');
        console.log('  3. System -> Scripts -> Add -> Name: wifi-connect-firstboot');
        console.log('  4. Paste the script above into Source');
        console.log('  5. Run: /system script run wifi-connect-firstboot');
        console.log('  6. Router reboots, gets IP 192.168.88.1 via DHCP');
        console.log('  7. Then SSH to 192.168.88.1 and run the bootstrap script');
        console.log('');

        warnings.push('SSH failed — first-boot script generated for MAC-connect setup');
        return {
          success: true,
          errors,
          warnings,
          firstBootScriptGenerated: true,
        };
      } catch (fbErr) {
        errors.push(`SSH failed: ${sshErr}`);
        errors.push(`First-boot script generation failed: ${fbErr instanceof Error ? fbErr.message : String(fbErr)}`);
        return { success: false, errors, warnings };
      }
    } finally {
      await ssh.disconnect();
    }
  }
}