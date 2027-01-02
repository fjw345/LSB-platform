/**
 * 纯 TypeScript 手写 SHA-256 哈希与 SplitMix32 确定性伪随机数发生器（成员 B / 任务 3.1）
 *
 * 零外部密码学依赖，不调用 node:crypto 或 Web Crypto API，
 * 同步可复现地将任意非空密钥字符串派生为 32 位种子并生成伪随机整数序列。
 */

const SHA256_INITIAL_HASH = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

const SHA256_ROUND_CONSTANTS = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const UINT32_MOD = 0x100000000;
const utf8Encoder = new TextEncoder();

function rotr32(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}

function toBytes(input: string | Uint8Array): Uint8Array {
  return typeof input === 'string' ? utf8Encoder.encode(input) : input;
}

/**
 * 标准 FIPS 180-4 SHA-256 摘要实现，输出 32 字节摘要。
 */
export function sha256(input: string | Uint8Array): Uint8Array {
  const message = toBytes(input);
  const messageLength = message.byteLength;
  const paddedLength = Math.ceil((messageLength + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(message, 0);
  padded[messageLength] = 0x80;

  // 写入 64 位大端序比特长度
  const paddedView = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  const bitLengthHigh = Math.floor(messageLength / 0x20000000) >>> 0;
  const bitLengthLow = (messageLength << 3) >>> 0;
  paddedView.setUint32(paddedLength - 8, bitLengthHigh, false);
  paddedView.setUint32(paddedLength - 4, bitLengthLow, false);

  let h0 = SHA256_INITIAL_HASH[0];
  let h1 = SHA256_INITIAL_HASH[1];
  let h2 = SHA256_INITIAL_HASH[2];
  let h3 = SHA256_INITIAL_HASH[3];
  let h4 = SHA256_INITIAL_HASH[4];
  let h5 = SHA256_INITIAL_HASH[5];
  let h6 = SHA256_INITIAL_HASH[6];
  let h7 = SHA256_INITIAL_HASH[7];

  const schedule = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      schedule[i] = paddedView.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = schedule[i - 15];
      const w2 = schedule[i - 2];
      const s0 = (rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3)) >>> 0;
      const s1 = (rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10)) >>> 0;
      schedule[i] = (schedule[i - 16] + s0 + schedule[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const bigS1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + bigS1 + ch + SHA256_ROUND_CONSTANTS[i] + schedule[i]) >>> 0;
      const bigS0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (bigS0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const digest = new Uint8Array(32);
  const digestView = new DataView(digest.buffer);
  digestView.setUint32(0, h0, false);
  digestView.setUint32(4, h1, false);
  digestView.setUint32(8, h2, false);
  digestView.setUint32(12, h3, false);
  digestView.setUint32(16, h4, false);
  digestView.setUint32(20, h5, false);
  digestView.setUint32(24, h6, false);
  digestView.setUint32(28, h7, false);
  return digest;
}

/**
 * 计算 SHA-256 的 64 位小写十六进制字符串表示。
 */
export function sha256Hex(input: string | Uint8Array): string {
  const digest = sha256(input);
  let hex = '';
  for (let i = 0; i < digest.length; i += 1) {
    hex += digest[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * 使用 SHA-256 对密钥 UTF-8 字节求摘要，再将 8 个大端序 uint32 字 XOR 折叠为 32 位种子。
 */
export function deriveSeedFromKey(key: string): number {
  const digest = sha256(key);
  const view = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  let seed = 0;
  for (let i = 0; i < 8; i += 1) {
    seed = (seed ^ view.getUint32(i * 4, false)) >>> 0;
  }
  return seed >>> 0;
}

/**
 * SplitMix32 确定性 32 位伪随机数发生器。
 */
export class SplitMix32 {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** 生成下一个无符号 32 位随机整数 [0, 2^32 - 1] */
  nextUint32(): number {
    this.state = (this.state + 0x9e3779b9) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 16), 0x85ebca6b) >>> 0;
    t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35) >>> 0;
    return (t ^ (t >>> 16)) >>> 0;
  }

  /** 生成下一个均匀分布浮点数 [0, 1) */
  nextFloat(): number {
    return this.nextUint32() / UINT32_MOD;
  }

  /**
   * 采用无偏拒绝采样生成闭区间 [min, max] 内的均匀随机整数。
   */
  nextInt(min: number, max: number): number {
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)) {
      throw new RangeError(`随机整数范围必须为安全整数：[${min}, ${max}]`);
    }
    if (min > max) {
      throw new RangeError(`随机整数下界 ${min} 不能大于上界 ${max}`);
    }
    if (min === max) {
      return min;
    }

    const range = max - min + 1;
    if (range > UINT32_MOD) {
      throw new RangeError(`随机整数跨度 ${range} 超出 32 位无符号范围`);
    }
    if (range === UINT32_MOD) {
      return min + this.nextUint32();
    }

    const limit = Math.floor(UINT32_MOD / range) * range;
    let value = this.nextUint32();
    while (value >= limit) {
      value = this.nextUint32();
    }
    return min + (value % range);
  }
}

/** 从 32 位数值种子创建 SplitMix32 实例 */
export function createSplitMix32(seed: number): SplitMix32 {
  return new SplitMix32(seed);
}

/** 从非空密钥字符串派生 SHA-256 种子并创建 SplitMix32 实例 */
export function createKeyedPrng(key: string): SplitMix32 {
  if (typeof key !== 'string' || key.trim().length === 0) {
    throw new RangeError('密钥不能为空（不能仅包含空白字符）');
  }
  return new SplitMix32(deriveSeedFromKey(key));
}
