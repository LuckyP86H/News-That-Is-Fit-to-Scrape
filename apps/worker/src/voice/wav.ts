// Reading and writing 16-bit mono PCM in a WAV (RIFF) container.

export interface PcmAudio {
  pcm: Uint8Array;
  sampleRate: number;
}

/** The samples of a mono 16-bit PCM WAV file. Throws on anything else. */
export function parseWav(data: Uint8Array): PcmAudio {
  const view = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (view.length < 12 || view.toString('ascii', 0, 4) !== 'RIFF' || view.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Not a WAV file');
  }
  let offset = 12;
  let sampleRate = 0;
  while (offset + 8 <= view.length) {
    const id = view.toString('ascii', offset, offset + 4);
    const size = view.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      const format = view.readUInt16LE(body);
      const channels = view.readUInt16LE(body + 2);
      sampleRate = view.readUInt32LE(body + 4);
      const bits = view.readUInt16LE(body + 14);
      if ((format !== 1 && format !== 0xfffe) || channels !== 1 || bits !== 16) {
        throw new Error(`Unsupported WAV format ${format}, ${channels} channels, ${bits} bits`);
      }
    } else if (id === 'data') {
      if (sampleRate === 0) throw new Error('WAV data before its format');
      // A streamed file may declare a larger size than it holds.
      const end = Math.min(body + size, view.length);
      return { pcm: view.subarray(body, end - ((end - body) % 2)), sampleRate };
    }
    offset = body + size + (size % 2);
  }
  throw new Error('WAV file has no audio data');
}

export function wavFile({ pcm, sampleRate }: PcmAudio): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export const pcmSeconds = ({ pcm, sampleRate }: PcmAudio): number => pcm.length / 2 / sampleRate;

export const silence = (milliseconds: number, sampleRate: number): Buffer =>
  Buffer.alloc(Math.round((milliseconds / 1000) * sampleRate) * 2);
