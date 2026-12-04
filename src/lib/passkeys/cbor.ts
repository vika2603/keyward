/**
 * Minimal deterministic RFC 8949 / CTAP2 canonical CBOR encoder.
 * Supports unsigned/negative integers, byte strings, UTF-8 text strings,
 * arrays, maps (Map or plain object), booleans, and null — everything needed
 * for WebAuthn COSE public keys and attestationObject encoding.
 */

export type CborValue =
  | number
  | boolean
  | null
  | string
  | Uint8Array
  | CborValue[]
  | Map<number | string, CborValue>
  | { [key: string]: CborValue }

const textEncoder = new TextEncoder()

const UINT32_MODULO = 0x100000000

function writeHead(output: number[], majorType: number, value: number): void {
  const prefix = majorType << 5
  if (value < 24) {
    output.push(prefix | value)
  } else if (value < 0x100) {
    output.push(prefix | 24, value)
  } else if (value < 0x10000) {
    output.push(prefix | 25, (value >>> 8) & 0xff, value & 0xff)
  } else if (value < UINT32_MODULO) {
    output.push(
      prefix | 26,
      (value >>> 24) & 0xff,
      (value >>> 16) & 0xff,
      (value >>> 8) & 0xff,
      value & 0xff,
    )
  } else {
    const high = Math.floor(value / UINT32_MODULO)
    const low = value >>> 0
    output.push(
      prefix | 27,
      (high >>> 24) & 0xff,
      (high >>> 16) & 0xff,
      (high >>> 8) & 0xff,
      high & 0xff,
      (low >>> 24) & 0xff,
      (low >>> 16) & 0xff,
      (low >>> 8) & 0xff,
      low & 0xff,
    )
  }
}

/** CTAP2 canonical map key order: shorter encoded key first, then bytewise lexicographical. */
function compareCanonicalKeys(first: Uint8Array, second: Uint8Array): number {
  if (first.length !== second.length) return first.length - second.length
  for (let index = 0; index < first.length; index++) {
    const diff = (first[index] ?? 0) - (second[index] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

function pushBytes(output: number[], bytes: Uint8Array): void {
  for (const byte of bytes) output.push(byte)
}

function encodeInteger(output: number[], value: number): void {
  if (!Number.isSafeInteger(value))
    throw new Error(`CBOR only supports safe integers, got ${value}`)
  if (value >= 0) writeHead(output, 0, value)
  else writeHead(output, 1, -1 - value)
}

function encodeMap(
  output: number[],
  value: Map<number | string, CborValue> | { [key: string]: CborValue },
): void {
  const encodedEntries: [Uint8Array, CborValue][] =
    value instanceof Map
      ? Array.from(value.entries(), ([key, entryValue]) => [
          cborEncode(key),
          entryValue,
        ])
      : Object.entries(value).map(([key, entryValue]) => [
          cborEncode(key),
          entryValue,
        ])
  encodedEntries.sort(([firstKey], [secondKey]) =>
    compareCanonicalKeys(firstKey, secondKey),
  )

  writeHead(output, 5, encodedEntries.length)
  for (const [encodedKey, entryValue] of encodedEntries) {
    pushBytes(output, encodedKey)
    encodeInto(output, entryValue)
  }
}

function encodeInto(output: number[], value: CborValue): void {
  if (value === null) {
    output.push(0xf6)
    return
  }
  if (typeof value === "boolean") {
    output.push(value ? 0xf5 : 0xf4)
    return
  }
  if (typeof value === "number") {
    encodeInteger(output, value)
    return
  }
  if (typeof value === "string") {
    const encoded = textEncoder.encode(value)
    writeHead(output, 3, encoded.length)
    pushBytes(output, encoded)
    return
  }
  if (value instanceof Uint8Array) {
    writeHead(output, 2, value.length)
    pushBytes(output, value)
    return
  }
  if (Array.isArray(value)) {
    writeHead(output, 4, value.length)
    for (const item of value) encodeInto(output, item)
    return
  }
  encodeMap(output, value)
}

export function cborEncode(value: CborValue): Uint8Array {
  const output: number[] = []
  encodeInto(output, value)
  return new Uint8Array(output)
}
