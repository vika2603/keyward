/**
 * Decoders that check what the authenticator produces. The extension only encodes CBOR and signs,
 * so these serve the unit and E2E tests alone.
 */
import type { CborValue } from "./cbor"

const textDecoder = new TextDecoder()

const UINT32_MODULO = 0x100000000

interface CborReader {
  readonly bytes: Uint8Array
  offset: number
}

function readBytes(reader: CborReader, length: number): Uint8Array {
  if (reader.offset + length > reader.bytes.length)
    throw new Error("Truncated CBOR input")
  const slice = reader.bytes.subarray(reader.offset, reader.offset + length)
  reader.offset += length
  return slice
}

function readUint32(reader: CborReader): number {
  const chunk = readBytes(reader, 4)
  return new DataView(chunk.buffer, chunk.byteOffset, 4).getUint32(0, false)
}

function readUint(reader: CborReader, additionalInfo: number): number {
  if (additionalInfo < 24) return additionalInfo
  if (additionalInfo === 24) return readBytes(reader, 1)[0] ?? 0
  if (additionalInfo === 25) {
    const chunk = readBytes(reader, 2)
    return new DataView(chunk.buffer, chunk.byteOffset, 2).getUint16(0, false)
  }
  if (additionalInfo === 26) return readUint32(reader)
  if (additionalInfo === 27) {
    const high = readUint32(reader)
    const low = readUint32(reader)
    return high * UINT32_MODULO + low
  }
  throw new Error(`Unsupported CBOR additional info ${additionalInfo}`)
}

function decodeSimpleValue(additionalInfo: number): boolean | null {
  if (additionalInfo === 20) return false
  if (additionalInfo === 21) return true
  if (additionalInfo === 22) return null
  throw new Error(`Unsupported CBOR simple value ${additionalInfo}`)
}

function decodeNext(reader: CborReader): CborValue {
  const initialByte = readBytes(reader, 1)[0] ?? 0
  const majorType = initialByte >>> 5
  const additionalInfo = initialByte & 0x1f

  switch (majorType) {
    case 0:
      return readUint(reader, additionalInfo)
    case 1:
      return -1 - readUint(reader, additionalInfo)
    case 2: {
      const length = readUint(reader, additionalInfo)
      return readBytes(reader, length).slice()
    }
    case 3: {
      const length = readUint(reader, additionalInfo)
      return textDecoder.decode(readBytes(reader, length))
    }
    case 4: {
      const length = readUint(reader, additionalInfo)
      const items: CborValue[] = []
      for (let index = 0; index < length; index++)
        items.push(decodeNext(reader))
      return items
    }
    case 5: {
      const length = readUint(reader, additionalInfo)
      const map = new Map<number | string, CborValue>()
      for (let index = 0; index < length; index++) {
        const key = decodeNext(reader)
        if (typeof key !== "number" && typeof key !== "string")
          throw new Error("Unsupported CBOR map key type")
        map.set(key, decodeNext(reader))
      }
      return map
    }
    case 7:
      return decodeSimpleValue(additionalInfo)
    default:
      throw new Error(`Unsupported CBOR major type ${majorType}`)
  }
}

/** Decodes one RFC 8949 CBOR value, maps as `Map`; trailing bytes are an error. */
export function cborDecode(bytes: Uint8Array): CborValue {
  const reader: CborReader = { bytes, offset: 0 }
  const value = decodeNext(reader)
  if (reader.offset !== bytes.length)
    throw new Error("Trailing bytes after CBOR value")
  return value
}

/** Converts an ASN.1 DER ECDSA P-256 signature back to 64-byte IEEE P1363 (used for WebCrypto verification). */
export function p1363FromDerSignature(
  derSignature: Uint8Array,
): Uint8Array<ArrayBuffer> {
  if (derSignature[0] !== 0x30)
    throw new Error("Invalid DER signature sequence")
  let offset = 2
  const readComponent = (): Uint8Array => {
    if (derSignature[offset] !== 0x02)
      throw new Error("Invalid DER integer tag")
    const length = derSignature[offset + 1] ?? 0
    offset += 2
    const slice = derSignature.subarray(offset, offset + length)
    offset += length
    const component = new Uint8Array(32)
    if (slice.length > 32) {
      // Drop leading 0x00 sign padding byte(s).
      component.set(slice.subarray(slice.length - 32))
    } else {
      component.set(slice, 32 - slice.length)
    }
    return component
  }
  const rComponent = readComponent()
  const sComponent = readComponent()
  const output = new Uint8Array(new ArrayBuffer(64))
  output.set(rComponent, 0)
  output.set(sComponent, 32)
  return output
}
