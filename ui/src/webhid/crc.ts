/** Verified Flydigi checksum & GPA6 RAM envelope utilities (mirrors src/protocol/crc.rs). */

export function sum8(data: Uint8Array, start = 0, end = data.length): number {
  let acc = 0;
  for (let i = start; i < end; i++) {
    acc = (acc + data[i]) & 0xff;
  }
  return acc;
}

export function sum16(data: Uint8Array, start = 0, end = data.length): number {
  let acc = 0;
  for (let i = start; i < end; i++) {
    acc = (acc + data[i]) & 0xffff;
  }
  return acc;
}

/** CRC16-CCITT (MSB-first poly 0x1021, no final XOR). GPA6 envelopes use init = 0xFFFF. */
export function crc16Ccitt(data: Uint8Array, init = 0xffff): number {
  let crc = init & 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= (data[i] << 8) & 0xffff;
    for (let b = 0; b < 8; b++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

/** Standard reflected IEEE CRC-32 (poly 0xEDB88320, init 0xFFFFFFFF, xorout 0xFFFFFFFF). */
export function crc32Ieee(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let b = 0; b < 8; b++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (~crc) >>> 0;
}

/** Wrap raw LGHT/XMUL payload with 4-byte GPA6 RAM envelope: [len:u16_le, crc16_ccitt:u16_le]. */
export function wrapRamEnvelope(payload: Uint8Array): Uint8Array {
  const totalLen = payload.length + 4;
  if (totalLen > 0xffff) {
    throw new Error(`RAM blob too long: ${totalLen}B > 65535`);
  }
  const crc = crc16Ccitt(payload, 0xffff);
  const out = new Uint8Array(totalLen);
  out[0] = totalLen & 0xff;
  out[1] = (totalLen >>> 8) & 0xff;
  out[2] = crc & 0xff;
  out[3] = (crc >>> 8) & 0xff;
  out.set(payload, 4);
  return out;
}

/** Unwrap and CRC16-validate a 4-byte GPA6 RAM envelope. */
export function unwrapRamEnvelope(raw: Uint8Array): Uint8Array {
  if (raw.length < 4) {
    throw new Error(`RAM envelope too short: ${raw.length} bytes`);
  }
  const totalLen = raw[0] | (raw[1] << 8);
  const expectedCrc = raw[2] | (raw[3] << 8);
  if (totalLen < 4 || totalLen > raw.length) {
    throw new Error(`RAM envelope length ${totalLen} out of bounds for ${raw.length} bytes`);
  }
  const payload = raw.subarray(4, totalLen);
  const actualCrc = crc16Ccitt(payload, 0xffff);
  if (actualCrc !== expectedCrc) {
    throw new Error(
      `RAM envelope CRC16 mismatch: got 0x${actualCrc.toString(16)}, expected 0x${expectedCrc.toString(16)}`,
    );
  }
  return payload;
}

export function crc16Hex(bytes: Uint8Array): string {
  return `0x${crc16Ccitt(bytes, 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}

export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function fromHex(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, '').replace(/\s+/g, '');
  if (clean.length % 2 !== 0) {
    throw new Error('Hex string must have even length');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function formatFwBcd(raw: number): string {
  return `${(raw >>> 12) & 0xf}.${(raw >>> 8) & 0xf}.${(raw >>> 4) & 0xf}.${raw & 0xf}`;
}
