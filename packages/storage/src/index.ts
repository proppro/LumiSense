import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { resolve, dirname, sep } from 'node:path';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Config } from '../../runtime/src/config.js';
export interface ObjectStorage {
  put(key: string, data: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  signedUrl?(key: string, ttl: number): Promise<string>;
}
export class LocalStorage implements ObjectStorage {
  constructor(private root: string) {}
  path(key: string) {
    const root = resolve(this.root),
      p = resolve(root, key);
    if (!p.startsWith(root + sep) || !/^[-a-zA-Z0-9/_.]+$/.test(key)) throw new Error('Invalid object key');
    return p;
  }
  async put(key: string, data: Buffer) {
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    const temp = target + '.' + crypto.randomUUID() + '.tmp';
    await writeFile(temp, data);
    await rename(temp, target);
  }
  get(key: string) {
    return readFile(this.path(key));
  }
  async delete(key: string) {
    await unlink(this.path(key)).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
  }
}
export function storage(c: Config): ObjectStorage {
  if (c.storageDriver === 'local') return new LocalStorage(c.localStoragePath);
  const options = {
    region: c.s3Region,
    credentials: { accessKeyId: c.s3Key, secretAccessKey: c.s3Secret },
  };
  const client = new S3Client({
    ...options,
    endpoint: c.s3Endpoint || undefined,
    forcePathStyle: !!c.s3Endpoint,
  });
  const signer = c.s3PublicEndpoint
    ? new S3Client({ ...options, endpoint: c.s3PublicEndpoint, forcePathStyle: true })
    : client;
  return {
    put: async (key, data, mime) => {
      await client.send(
        new PutObjectCommand({ Bucket: c.s3Bucket, Key: key, Body: data, ContentType: mime }),
      );
    },
    get: async (key) => {
      const r = await client.send(new GetObjectCommand({ Bucket: c.s3Bucket, Key: key }));
      if (!r.Body) throw new Error('Object missing');
      return Buffer.from(await r.Body.transformToByteArray());
    },
    delete: async (key) => {
      await client.send(new DeleteObjectCommand({ Bucket: c.s3Bucket, Key: key }));
    },
    signedUrl: (key, ttl) =>
      getSignedUrl(signer, new GetObjectCommand({ Bucket: c.s3Bucket, Key: key }), { expiresIn: ttl }),
  };
}
