import { NodeSSH } from 'node-ssh';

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
    // NodeSSH doesn't have putString, use putFile with a temp file or execCommand
    await this.ssh.execCommand(`cat > ${remotePath} << 'EOF'\n${content}\nEOF`);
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