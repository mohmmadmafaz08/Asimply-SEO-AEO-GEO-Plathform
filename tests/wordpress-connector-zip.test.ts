import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { crc32, inflateRawSync } from 'node:zlib';
import { connectorZip } from '../scripts/connector-zip.mjs';

const SOURCE = 'wordpress/asimply-connector';

/** Reads every entry through the central directory, as an unzip tool would. */
function entries(zip: Buffer): Map<string, Buffer> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end > 0, 'has an end-of-central-directory record');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i += 1) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50);
    const crc = zip.readUInt32LE(at + 16);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const offset = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const localName = zip.readUInt16LE(offset + 26);
    const data = inflateRawSync(zip.subarray(offset + 30 + localName + zip.readUInt16LE(offset + 28), offset + 30 + localName + size));
    assert.equal(crc32(data), crc, `${name}: checksum`);
    out.set(name, data);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return out;
}

test('the connector zip holds the plugin under one asimply-connector/ folder, byte for byte', () => {
  const zip = connectorZip(SOURCE);
  const files = entries(zip);
  assert.deepEqual([...files.keys()].sort(), ['asimply-connector/asimply-connector.php', 'asimply-connector/readme.txt']);
  assert.ok(files.get('asimply-connector/asimply-connector.php')!.equals(readFileSync(`${SOURCE}/asimply-connector.php`)));
  assert.match(files.get('asimply-connector/asimply-connector.php')!.toString('utf8'), /Plugin Name:\s*Asimply Connector/);
  assert.ok(connectorZip(SOURCE).equals(zip), 'the same sources give the same bytes');
});
