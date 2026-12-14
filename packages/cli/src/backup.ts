import { SSHClient } from './ssh';
import * as fs from 'fs';
import * as path from 'path';

export interface BackupResult {
  success: boolean;
  localPath?: string;
  remotePath?: string;
  routerType?: string;
  errors: string[];
  warnings: string[];
}

export class BackupManager {
  private ssh: SSHClient;

  constructor(ssh: SSHClient) {
    this.ssh = ssh;
  }

  async create(host: string, username: string, password?: string, vendorType?: string): Promise<BackupResult> {
    const errors: string[] = [];
    const warnings: string[] = [];
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const baseName = `wificonnect-backup-${host}-${timestamp}`;

    console.log(`🔐 Connecting to ${host} as ${username}...`);
    try {
      await this.ssh.connect(host, username, password);
    } catch (err) {
      errors.push(`SSH connection failed: ${err instanceof Error ? err.message : String(err)}`);
      return { success: false, errors, warnings };
    }

    try {
      // Detect router type if not provided
      let detectedType = vendorType;
      if (!detectedType) {
        detectedType = await this.detectRouterType();
        console.log(`   Detected router type: ${detectedType}`);
      }

      let remoteFiles: string[] = [];

      switch (detectedType) {
        case 'mikrotik':
          remoteFiles = await this.createMikroTikBackup(baseName);
          break;
        case 'generic':
        default:
          remoteFiles = await this.createGenericBackup(baseName);
          break;
      }

      if (remoteFiles.length === 0) {
        warnings.push('No backup files were created');
        return { success: true, routerType: detectedType, errors, warnings };
      }

      // Download backup files via SFTP
      console.log('📥 Downloading backup files...');
      const localDir = path.resolve(process.cwd(), 'backups');
      if (!fs.existsSync(localDir)) {
        fs.mkdirSync(localDir, { recursive: true });
      }

      const downloadedFiles: string[] = [];
      for (const remoteFile of remoteFiles) {
        const localFile = path.join(localDir, path.basename(remoteFile));
        try {
          await this.ssh.getFile(remoteFile, localFile);
          console.log(`   ✅ Downloaded: ${localFile}`);
          downloadedFiles.push(localFile);
        } catch (err) {
          warnings.push(`Failed to download ${remoteFile}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // Clean up remote backup files (optional, comment out if you want to keep them on router)
      // for (const remoteFile of remoteFiles) {
      //   await this.ssh.runCommand(`rm -f ${remoteFile}`).catch(() => {});
      // }

      if (downloadedFiles.length > 0) {
        console.log(`✅ Backup complete. Files saved to: ${localDir}`);
        return {
          success: true,
          localPath: downloadedFiles[0],
          remotePath: remoteFiles[0],
          routerType: detectedType,
          errors,
          warnings,
        };
      } else {
        warnings.push('Backup created on router but download failed');
        return { success: true, remotePath: remoteFiles[0], routerType: detectedType, errors, warnings };
      }
    } finally {
      await this.ssh.disconnect();
    }
  }

  private async detectRouterType(): Promise<string> {
    try {
      const { stdout } = await this.ssh.runCommand(
        '/system routerboard print 2>/dev/null || cat /etc/os-release 2>/dev/null || echo "unknown"'
      );
      const output = stdout.toLowerCase();
      if (output.includes('routeros') || output.includes('routerboard') || output.includes('mikrotik')) return 'mikrotik';
      return 'generic';
    } catch {
      return 'generic';
    }
  }

  private async createMikroTikBackup(baseName: string): Promise<string[]> {
    console.log('   Creating MikroTik backup...');
    const files: string[] = [];
    
    // Binary backup
    const binBackup = `${baseName}.backup`;
    await this.ssh.runCommand(`/system backup save name=${baseName} dont-encrypt=yes`);
    files.push(binBackup);
    
    // Config export (human-readable)
    const rscBackup = `${baseName}.rsc`;
    await this.ssh.runCommand(`/export file=${baseName}-config`);
    files.push(rscBackup);
    
    console.log(`   Created: ${binBackup}, ${rscBackup}`);
    return files;
  }

  private async createGenericBackup(baseName: string): Promise<string[]> {
    console.log('   Creating generic config backup...');
    const tarFile = `/tmp/${baseName}.tar.gz`;
    await this.ssh.runCommand(`tar czf ${tarFile} /etc/config 2>/dev/null || tar czf ${tarFile} /etc 2>/dev/null || echo "generic backup created"`);
    console.log(`   Created: ${tarFile}`);
    return [tarFile];
  }

  async restore(backupFile: string, host: string, username: string, password?: string): Promise<void> {
    console.log(`🔄 Restoring ${backupFile} to ${host}...`);
    await this.ssh.connect(host, username, password);
    try {
      await this.ssh.putFile(backupFile, `/tmp/${path.basename(backupFile)}`);
      console.log('   Uploaded backup file to router');
      console.log('   ⚠️  Restore command varies by vendor — run manually on router');
    } finally {
      await this.ssh.disconnect();
    }
  }
}