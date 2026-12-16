import { NodeSSH } from 'node-ssh';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export class SSHClient {
  private ssh = new NodeSSH();
  private connected = false;

  async connect(host: string, username: string, password?: string, port = 22): Promise<void> {
    await this.ssh.connect({
      host,
      username,
      password,
      port,
      tryKeyboard: true,
      onKeyboardInteractive: (_name: string, _instructions: string, _instructionsLang: string, _prompts: unknown[], finish: (responses: string[]) => void) => {
        if (password) {
          finish([password]);
        }
      },
    });
    this.connected = true;
  }

  async runCommand(command: string): Promise<{ code: number; stdout: string; stderr: string }> {
    if (!this.connected) throw new Error('SSH not connected');
    const result = await this.ssh.execCommand(command);
    return {
      code: result.code ?? 0,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
    };
  }

  async putFile(localPath: string, remotePath: string): Promise<void> {
    if (!this.connected) throw new Error('SSH not connected');
    await this.ssh.putFile(localPath, remotePath);
  }

  async getFile(remotePath: string, localPath: string): Promise<void> {
    if (!this.connected) throw new Error('SSH not connected');
    await this.ssh.getFile(localPath, remotePath);
  }

  async putString(content: string, remotePath: string): Promise<void> {
    if (!this.connected) throw new Error('SSH not connected');
    // Upload via SFTP, not a shell heredoc: RouterOS SSH is not a unix shell
    // (no `cat`), but its SFTP server accepts plain file uploads.
    const tmp = path.join(os.tmpdir(), `wificonnect-upload-${Date.now()}-${Math.floor(Math.random() * 1e9)}`);
    try {
      fs.writeFileSync(tmp, content, 'utf8');
      await this.ssh.putFile(tmp, remotePath);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  async isConnected(): Promise<boolean> {
    return this.connected;
  }

  async disconnect(): Promise<void> {
    if (this.connected) {
      this.ssh.dispose();
      this.connected = false;
    }
  }
}