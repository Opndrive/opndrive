/**
 * Listing a whole folder and reading its objects as stored, against a real
 * S3-compatible server: what a folder downloaded as one ZIP relies on.
 *
 * The unit tests check the requests made; these check what a server answers,
 * which is where paging and the Content-Encoding override could go wrong.
 *
 * Skipped unless S3_IT_ENDPOINT, S3_IT_ACCESS_KEY_ID and S3_IT_SECRET_ACCESS_KEY
 * are set, as for the multipart suite. Against a local MinIO:
 *
 *   S3_IT_ENDPOINT=http://localhost:19000 S3_IT_ACCESS_KEY_ID=... \
 *   S3_IT_SECRET_ACCESS_KEY=... pnpm vitest run src/tests/folder-listing.integration.test.ts
 *
 * S3_IT_BUCKET (default `opndrive-integration`) is created if it is missing.
 * Everything this suite writes is under one prefix, removed at the end.
 */
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { BYOS3ApiProvider } from '../index.js';
import type { PrefixObject } from '../core/types.js';

const ENDPOINT = process.env.S3_IT_ENDPOINT;
const ACCESS_KEY_ID = process.env.S3_IT_ACCESS_KEY_ID;
const SECRET_ACCESS_KEY = process.env.S3_IT_SECRET_ACCESS_KEY;
const BUCKET = process.env.S3_IT_BUCKET || 'opndrive-integration';
const REGION = process.env.S3_IT_REGION || 'us-east-1';

const configured = Boolean(ENDPOINT && ACCESS_KEY_ID && SECRET_ACCESS_KEY);
const describeIfConfigured = configured ? describe : describe.skip;

const RUN_PREFIX = `integration/${Date.now()}-${randomBytes(3).toString('hex')}/`;
const FOLDER = `${RUN_PREFIX}Trip/`;
/** One more than S3's largest page, so the listing has to follow a continuation token. */
const FILE_COUNT = 1001;

const client = new S3Client({
  endpoint: ENDPOINT,
  region: REGION,
  forcePathStyle: true,
  credentials: { accessKeyId: ACCESS_KEY_ID ?? '', secretAccessKey: SECRET_ACCESS_KEY ?? '' },
});

const provider = new BYOS3ApiProvider(
  {
    endpoint: ENDPOINT,
    region: REGION,
    accessKeyId: ACCESS_KEY_ID ?? '',
    secretAccessKey: SECRET_ACCESS_KEY ?? '',
    bucketName: BUCKET,
    prefix: '',
  },
  'BYO'
);

const fileKey = (n: number) => `${FOLDER}photos/${String(n).padStart(4, '0')}.txt`;

async function put(key: string, body: Uint8Array | string, extra: object = {}) {
  await client.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ...extra }));
}

async function listAll(prefix: string, signal?: AbortSignal) {
  const pages: PrefixObject[][] = [];
  for await (const page of provider.listObjectPagesFromPrefix(prefix, { signal })) {
    pages.push(page);
  }
  return pages;
}

describeIfConfigured('a folder listed and read for a ZIP, against a real S3 server', () => {
  beforeAll(async () => {
    try {
      await client.send(new CreateBucketCommand({ Bucket: BUCKET }));
    } catch (error) {
      const name = (error as { name?: string }).name;
      if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') throw error;
    }

    const keys = Array.from({ length: FILE_COUNT }, (_, n) => fileKey(n));
    for (let i = 0; i < keys.length; i += 50) {
      await Promise.all(keys.slice(i, i + 50).map((key) => put(key, key)));
    }
    // An empty folder, which only its marker records.
    await put(`${FOLDER}empty/`, '');
    // A sibling whose name starts the same way, which is not in the folder.
    await put(`${RUN_PREFIX}Trip-2/elsewhere.txt`, 'not in the folder');
  }, 180_000);

  afterAll(async () => {
    if (!configured) return;
    let token: string | undefined;
    do {
      const list = await client.send(
        new ListObjectsV2Command({ Bucket: BUCKET, Prefix: RUN_PREFIX, ContinuationToken: token })
      );
      const objects = (list.Contents ?? []).map(({ Key }) => ({ Key: Key! }));
      if (objects.length > 0) {
        await client.send(
          new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: objects, Quiet: true } })
        );
      }
      token = list.NextContinuationToken;
    } while (token);
  }, 120_000);

  it('lists every object under the folder, page after page, and nothing beside it', async () => {
    const pages = await listAll(FOLDER);
    const objects = pages.flat();

    expect(pages.length).toBeGreaterThan(1);
    expect(objects).toHaveLength(FILE_COUNT + 1);
    expect(new Set(objects.map((object) => object.key)).size).toBe(objects.length);
    expect(objects.every((object) => object.key.startsWith(FOLDER))).toBe(true);
    expect(objects.map((object) => object.key)).toContain(`${FOLDER}empty/`);
  });

  it('says how large each object is, and which version, as the archive needs', async () => {
    const objects = (await listAll(FOLDER)).flat();
    const first = objects.find((object) => object.key === fileKey(0))!;

    // Each file holds its own key.
    expect(first.size).toBe(fileKey(0).length);
    expect(first.etag).toMatch(/^"[0-9a-f]+"$/);
    expect(first.lastModified).toBeInstanceOf(Date);
    expect(objects.find((object) => object.key === `${FOLDER}empty/`)!.size).toBe(0);
  });

  it('stops when the signal is aborted', async () => {
    const controller = new AbortController();
    const listing = provider.listObjectPagesFromPrefix(FOLDER, { signal: controller.signal });

    const firstPage = await listing.next();
    expect(firstPage.done).toBe(false);
    controller.abort();

    await expect(listing.next()).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('reads an object stored gzipped as its stored bytes', async () => {
    // A website's assets are often stored this way. Undecoded, the archive
    // holds the bytes whose size the listing gave.
    const original = 'console.log("hello");\n'.repeat(200);
    const stored = gzipSync(original);
    const key = `${RUN_PREFIX}site/app.js`;
    await put(key, stored, { ContentEncoding: 'gzip', ContentType: 'application/javascript' });

    const url = await provider.getSignedUrl({
      key,
      expiryInSeconds: 60,
      isPreview: false,
      responseContentEncoding: 'identity',
    });
    const response = await fetch(url);
    const bytes = new Uint8Array(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get('content-encoding')).toBe('identity');
    expect(bytes.byteLength).toBe(stored.byteLength);
    expect(Buffer.from(bytes).equals(stored)).toBe(true);
  });
});
