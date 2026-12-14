import { BaseRouterInstaller, InstallContext, InstallResult } from '../base';
import { VendorType } from '@wificonnect/contracts';

export class GenericInstaller extends BaseRouterInstaller {
  displayName = 'Generic HTTP';
  constructor() {
    super('generic');
  }

  async install(ctx: InstallContext): Promise<InstallResult> {
    const errors: string[] = [];
    const warnings: string[] = [];

    try {
      console.log('📡 Generic HTTP Router Setup');
      console.log(`   API Base: ${ctx.apiBase}`);
      console.log(`   Site ID: ${ctx.siteId}`);
      console.log('');

      // Get the registration token from the API
      console.log('🔐 Creating registration token...');
      const client = new (require('../client').WifiConnectClient)(ctx.apiKey, ctx.apiBase);
      const { token: registrationToken, script_download_url } = await client.createRegistrationToken(ctx.siteId, ctx.vendorType, `Generic Router`);

      // Generate the authoritative bootstrap script from the API
      console.log('📜 Generating bootstrap script from API...');
      const script = await client.generateBootstrapScript(ctx.siteId, ctx.vendorType, registrationToken, ctx.routerConfig);

      console.log('');
      console.log('📋 Bootstrap script generated. You have two options:');
      console.log('');
      console.log('  Option 1: Run the script directly on your router (if it supports shell):');
      console.log('    1. Copy the script below to your router');
      console.log('    2. Make it executable: chmod +x bootstrap.sh');
      console.log('    3. Run it: ./bootstrap.sh');
      console.log('');
      console.log('  Option 2: Use the script download URL (requires router to fetch from API):');
      console.log(`    ${script_download_url}`);
      console.log('');
      console.log('--- SCRIPT START ---');
      console.log(script);
      console.log('--- SCRIPT END ---');
      console.log('');
      console.log('✅ Generic setup instructions displayed');
      return { success: true, errors, warnings };
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      return { success: false, errors, warnings };
    }
  }
}