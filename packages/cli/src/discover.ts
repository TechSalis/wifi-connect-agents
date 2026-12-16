import * as net from 'net';
import * as os from 'os';
import { execFileSync } from 'child_process';
import type { VendorType } from './base';

export interface DiscoveredRouter {
  ip: string;
  /** Open ports among the probed set, ascending. */
  ports: number[];
  sshBanner?: string;
  httpServer?: string;
  /** Higher is a better match for the requested vendor. */
  score: number;
  /** Detected vendor when fingerprints are conclusive (e.g. MikroTik). */
  vendorHint?: string;
}

export interface DiscoverOptions {
  vendorType?: VendorType;
  /** Explicit CIDR to scan, e.g. 192.168.88.0/24. Overrides subnet guessing. */
  network?: string;
  /** Per-connection timeout in ms. Default 350. */
  timeoutMs?: number;
  /** Hard cap on probed hosts. Default 1024. */
  maxHosts?: number;
}

const PROBE_PORTS = [8291, 22, 443, 80];
const FALLBACK_GATEWAYS = ['192.168.88.1', '192.168.1.1', '192.168.0.1', '10.0.0.1', '172.16.0.1'];

// --- IPv4 helpers -----------------------------------------------------------

function ipToInt(ip: string): number | null {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return null;
  return ((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + parts[3];
}

function intToIp(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

function isPrivateIp(ip: string): boolean {
  const n = ipToInt(ip);
  if (n === null) return false;
  const a = (n >>> 24) & 255;
  const b = (n >>> 16) & 255;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

interface Subnet {
  network: number;
  prefix: number;
}

function subnetOf(ip: string, prefix: number): Subnet | null {
  const n = ipToInt(ip);
  if (n === null) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return { network: (n & mask) >>> 0, prefix };
}

function parseCidr(cidr: string): Subnet | null {
  const [ip, prefixStr] = cidr.split('/');
  const prefix = prefixStr === undefined ? 32 : Number(prefixStr);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  return subnetOf(ip.trim(), prefix);
}

function netmaskToPrefix(netmask: string): number {
  const n = ipToInt(netmask);
  if (n === null) return 32;
  let bits = 0;
  for (let i = 31; i >= 0; i--) {
    if ((n >>> i) & 1) bits++;
  }
  return bits;
}

// --- Candidate collection ---------------------------------------------------

interface Candidate {
  ip: string;
  boost: number;
}

function localSubnets(): Subnet[] {
  const subnets: Subnet[] = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces ?? []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        const subnet = subnetOf(iface.address, netmaskToPrefix(iface.netmask));
        if (subnet) subnets.push(subnet);
      }
    }
  }
  return subnets;
}

function defaultGateway(): string | null {
  try {
    if (process.platform === 'darwin') {
      const out = execFileSync('route', ['-n', 'get', 'default'], { encoding: 'utf8', timeout: 3000 });
      return out.match(/gateway:\s*(\S+)/)?.[1] ?? null;
    }
    if (process.platform === 'linux') {
      const out = execFileSync('ip', ['route', 'show', 'default'], { encoding: 'utf8', timeout: 3000 });
      return out.match(/default via (\S+)/)?.[1] ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

function arpIps(): string[] {
  try {
    const out = execFileSync('arp', ['-a'], { encoding: 'utf8', timeout: 5000 });
    return [...out.matchAll(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g)].map((m) => m[0]);
  } catch {
    return [];
  }
}

function collectCandidates(options: DiscoverOptions): Candidate[] {
  const maxHosts = options.maxHosts ?? 1024;
  const byIp = new Map<string, number>();
  const add = (ip: string, boost: number) => {
    if (ipToInt(ip) === null) return;
    const cur = byIp.get(ip) ?? 0;
    byIp.set(ip, Math.max(cur, boost));
  };

  if (options.network) {
    const subnet = parseCidr(options.network);
    if (subnet) {
      const count = 2 ** (32 - subnet.prefix);
      const start = subnet.prefix >= 31 ? subnet.network : subnet.network + 1;
      const end = subnet.prefix >= 31 ? subnet.network + count : subnet.network + count - 1;
      for (let ip = start; ip < end && byIp.size < maxHosts; ip++) {
        add(intToIp(ip), 10);
      }
      return [...byIp.entries()].map(([ip, boost]) => ({ ip, boost })).sort((a, b) => b.boost - a.boost);
    }
  }

  const subnets = localSubnets();
  const gateway = defaultGateway();
  if (gateway) add(gateway, 30);
  FALLBACK_GATEWAYS.forEach((ip, i) => add(ip, 20 - i));

  for (const ip of arpIps()) {
    if (!isPrivateIp(ip)) continue;
    const n = ipToInt(ip)!;
    const inLocalSubnet = subnets.some((s) => {
      const mask = s.prefix === 0 ? 0 : (0xffffffff << (32 - s.prefix)) >>> 0;
      return ((n & mask) >>> 0) === s.network;
    });
    add(ip, inLocalSubnet ? 15 : 5);
  }

  for (const subnet of subnets) {
    const count = 2 ** (32 - subnet.prefix);
    if (count <= 1024) {
      const start = subnet.prefix >= 31 ? subnet.network : subnet.network + 1;
      const end = subnet.prefix >= 31 ? subnet.network + count : subnet.network + count - 1;
      for (let ip = start; ip < end && byIp.size < maxHosts; ip++) {
        add(intToIp(ip), 5);
      }
    } else {
      // Large subnet: only the usual router addresses are worth probing.
      add(intToIp(subnet.network + 1), 8);
      add(intToIp(subnet.network + 254), 8);
    }
  }

  return [...byIp.entries()]
    .map(([ip, boost]) => ({ ip, boost }))
    .sort((a, b) => b.boost - a.boost)
    .slice(0, maxHosts);
}

// --- Probing ----------------------------------------------------------------

function probePort(ip: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: ip, port, timeout: timeoutMs });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function grabBanner(ip: string, port: number, timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: ip, port, timeout: timeoutMs });
    let data = '';
    const finish = () => {
      socket.destroy();
      resolve(data.trim());
    };
    socket.once('connect', () => {
      if (port === 80) socket.write('HEAD / HTTP/1.0\r\nHost: ' + ip + '\r\n\r\n');
    });
    socket.on('data', (chunk) => {
      data += chunk.toString('utf8');
      if (data.length > 512) finish();
    });
    socket.once('timeout', finish);
    socket.once('error', finish);
    socket.once('end', finish);
  });
}

function scoreRouter(
  ip: string,
  ports: number[],
  sshBanner: string | undefined,
  httpServer: string | undefined,
  boost: number,
  vendorType: VendorType | undefined
): { score: number; vendorHint?: string } {
  let score = boost;
  let vendorHint: string | undefined;
  const banner = (sshBanner ?? '').toLowerCase();
  const server = (httpServer ?? '').toLowerCase();

  if (ports.includes(8291)) {
    // Winbox/MAC discovery port: only MikroTik RouterOS listens on 8291.
    score += 50;
    vendorHint = 'mikrotik';
  }
  if (banner.includes('mikrotik') || banner.includes('routeros')) {
    score += 40;
    vendorHint = 'mikrotik';
  }
  if (server.includes('mikrotik') || server.includes('routeros')) {
    score += 40;
    vendorHint = 'mikrotik';
  }
  if (ports.includes(22)) score += 5;
  if (ports.includes(80) || ports.includes(443)) score += 5;
  if (vendorType && vendorHint === vendorType) score += 20;
  if (vendorType === 'mikrotik' && !vendorHint && ports.includes(22)) score += 2;

  return { score, vendorHint };
}

async function probeHost(candidate: Candidate, options: DiscoverOptions): Promise<DiscoveredRouter | null> {
  const timeoutMs = options.timeoutMs ?? 350;
  const open = await Promise.all(
    PROBE_PORTS.map(async (port) => ((await probePort(candidate.ip, port, timeoutMs)) ? port : null))
  );
  const ports = open.filter((p): p is number => p !== null).sort((a, b) => a - b);
  if (ports.length === 0) return null;

  let sshBanner: string | undefined;
  let httpServer: string | undefined;
  if (ports.includes(22)) {
    sshBanner = await grabBanner(candidate.ip, 22, timeoutMs);
  }
  if (ports.includes(80)) {
    const head = await grabBanner(candidate.ip, 80, timeoutMs);
    httpServer = head.match(/Server:\s*([^\r\n]+)/i)?.[1];
  }

  const { score, vendorHint } = scoreRouter(candidate.ip, ports, sshBanner, httpServer, candidate.boost, options.vendorType);
  return {
    ip: candidate.ip,
    ports,
    sshBanner: sshBanner || undefined,
    httpServer,
    score,
    vendorHint,
  };
}

/**
 * Find likely routers on the local network without being told an IP:
 * default gateway + ARP neighbours + a bounded sweep of the local subnet,
 * fingerprinted by Winbox port (8291), SSH banner, and HTTP Server header.
 * A factory MikroTik at 192.168.88.1 is covered by the static fallbacks.
 */
export async function discoverRouters(options: DiscoverOptions = {}): Promise<DiscoveredRouter[]> {
  const candidates = collectCandidates(options);
  const found: DiscoveredRouter[] = [];
  const CONCURRENCY = 40;
  let next = 0;

  async function worker(): Promise<void> {
    while (next < candidates.length) {
      const candidate = candidates[next++];
      const hit = await probeHost(candidate, options);
      if (hit) found.push(hit);
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, candidates.length) }, () => worker()));
  return found.sort((a, b) => b.score - a.score);
}
