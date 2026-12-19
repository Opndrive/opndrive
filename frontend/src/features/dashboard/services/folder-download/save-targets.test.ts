// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { chooseSaveTarget, MEMORY_MAX_BYTES, MemoryTarget, type SaveTarget } from './save-targets';

const bytes = (...values: number[]) => new Uint8Array(values);

function source(parts: Uint8Array[], failWith?: Error) {
  const state = { cancelled: false };
  let index = 0;
  const open = () =>
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index < parts.length) controller.enqueue(parts[index++]!);
        else if (failWith) controller.error(failWith);
        else controller.close();
      },
      cancel() {
        state.cancelled = true;
      },
    });
  return { open, state };
}

/** A picked file: what the dialog returns, writing into memory. */
function pickedFile(options: { existingSize?: number; failWrite?: DOMException } = {}) {
  const written: number[] = [];
  const state = { closed: false, aborted: false };
  const handle = {
    getFile: vi.fn(async () => ({ size: options.existingSize ?? 0 })),
    remove: vi.fn(async () => {}),
    createWritable: vi.fn(
      async () =>
        new WritableStream<Uint8Array>({
          write(chunk) {
            if (options.failWrite) throw options.failWrite;
            written.push(...chunk);
          },
          close() {
            state.closed = true;
          },
          abort() {
            state.aborted = true;
          },
        })
    ),
  };
  const picker = vi.fn(async () => handle as unknown as FileSystemFileHandle);
  return { handle, picker, written, state };
}

async function pick(file: ReturnType<typeof pickedFile>): Promise<SaveTarget> {
  const target = await chooseSaveTarget('photos.zip', { picker: file.picker, secure: true });
  expect(target?.kind).toBe('picker');
  return target!;
}

describe('choosing where to save', () => {
  it('asks with the save dialog where the browser has one', async () => {
    const file = pickedFile();
    const serviceWorkerTarget = vi.fn();

    await pick(file);
    await chooseSaveTarget('photos.zip', {
      picker: file.picker,
      secure: true,
      serviceWorkerTarget,
    });

    expect(file.picker).toHaveBeenCalledWith({
      suggestedName: 'photos.zip',
      types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }],
      id: 'opndrive-folder-zip',
      startIn: 'downloads',
    });
    expect(serviceWorkerTarget).not.toHaveBeenCalled();
  });

  it('stops there when the user closes the dialog', async () => {
    const picker = vi.fn(async () => {
      throw new DOMException('The user aborted a request.', 'AbortError');
    });
    const serviceWorkerTarget = vi.fn();

    const target = await chooseSaveTarget('photos.zip', {
      picker,
      secure: true,
      canUseServiceWorker: true,
      serviceWorkerTarget,
    });

    expect(target).toBeNull();
    expect(serviceWorkerTarget).not.toHaveBeenCalled();
  });

  it('uses the download helper when the dialog cannot be shown', async () => {
    const picker = vi.fn(async () => {
      throw new DOMException('Must be handling a user gesture.', 'SecurityError');
    });
    const helper = { kind: 'service-worker' } as SaveTarget;

    const target = await chooseSaveTarget('photos.zip', {
      picker,
      secure: true,
      canUseServiceWorker: true,
      serviceWorkerTarget: async () => helper,
    });

    expect(target).toBe(helper);
  });

  it('uses the download helper where there is no dialog', async () => {
    const helper = { kind: 'service-worker' } as SaveTarget;
    const serviceWorkerTarget = vi.fn(async () => helper);

    const target = await chooseSaveTarget('photos.zip', {
      picker: null,
      secure: true,
      canUseServiceWorker: true,
      serviceWorkerTarget,
    });

    expect(target).toBe(helper);
    expect(serviceWorkerTarget).toHaveBeenCalledWith('photos.zip');
  });

  it('holds the archive in memory when the helper cannot be registered', async () => {
    const target = await chooseSaveTarget('photos.zip', {
      picker: null,
      secure: true,
      canUseServiceWorker: true,
      serviceWorkerTarget: async () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });

    expect(target?.kind).toBe('memory');
    expect(target?.maxBytes).toBe(MEMORY_MAX_BYTES);
    expect(target?.tooLargeMessage(5 * 1024 ** 3)).toMatch(/5\.0 GB.*private windows/);
  });

  it('holds the archive in memory over plain http, and says why', async () => {
    const serviceWorkerTarget = vi.fn();

    const target = await chooseSaveTarget('photos.zip', {
      picker: null,
      secure: false,
      canUseServiceWorker: true,
      serviceWorkerTarget,
    });

    expect(target?.kind).toBe('memory');
    expect(serviceWorkerTarget).not.toHaveBeenCalled();
    expect(target?.tooLargeMessage(3 * 1024 ** 3)).toMatch(/3\.0 GB.*https:\/\//);
  });

  it('holds the archive in memory where there are no service workers', async () => {
    const target = await chooseSaveTarget('photos.zip', {
      picker: null,
      secure: true,
      canUseServiceWorker: false,
      serviceWorkerTarget: vi.fn(),
    });

    expect(target?.kind).toBe('memory');
  });
});

describe('writing into the picked file', () => {
  it('writes the whole archive and closes the file', async () => {
    const file = pickedFile();
    const target = await pick(file);

    await target.write(source([bytes(1, 2), bytes(3)]).open, 3, new AbortController().signal);

    expect(file.written).toEqual([1, 2, 3]);
    expect(file.state.closed).toBe(true);
    expect(file.handle.remove).not.toHaveBeenCalled();
  });

  it('removes the empty file it made when the archive fails, and passes on why', async () => {
    const file = pickedFile();
    const target = await pick(file);
    const failure = new Error('"a.txt" is no longer in the bucket.');

    await expect(
      target.write(source([bytes(1)], failure).open, 9, new AbortController().signal)
    ).rejects.toBe(failure);

    expect(file.state.aborted).toBe(true);
    expect(file.handle.remove).toHaveBeenCalled();
  });

  it('never removes a file that was there before', async () => {
    const file = pickedFile({ existingSize: 1234 });
    const target = await pick(file);

    await expect(
      target.write(source([], new Error('failed')).open, 9, new AbortController().signal)
    ).rejects.toThrow('failed');
    await target.discard();

    expect(file.handle.remove).not.toHaveBeenCalled();
  });

  it('says when the disk is full, and stops making the archive', async () => {
    const file = pickedFile({
      failWrite: new DOMException('Not enough space.', 'QuotaExceededError'),
    });
    const target = await pick(file);
    const archive = source([bytes(1), bytes(2)]);

    await expect(target.write(archive.open, 2, new AbortController().signal)).rejects.toThrow(
      'There is not enough free space on the disk for this folder.'
    );
    expect(archive.state.cancelled).toBe(true);
  });

  it('reports a cancel as a cancel, and cleans up', async () => {
    const file = pickedFile();
    const target = await pick(file);
    const controller = new AbortController();
    const open = () =>
      new ReadableStream<Uint8Array>({
        pull(streamController) {
          streamController.enqueue(bytes(1));
          controller.abort();
        },
      });

    await expect(target.write(open, 100, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(file.handle.remove).toHaveBeenCalled();
  });

  it('says when the browser will not let it write', async () => {
    const file = pickedFile();
    file.handle.createWritable.mockRejectedValueOnce(
      new DOMException('Denied.', 'NotAllowedError')
    );
    const target = await pick(file);
    const archive = source([bytes(1)]);
    const open = vi.fn(archive.open);

    await expect(target.write(open, 1, new AbortController().signal)).rejects.toThrow(
      'The browser did not allow Opndrive to write to the file you chose.'
    );
    expect(open).not.toHaveBeenCalled();
  });

  it('removes the empty file when the download is given up before it starts', async () => {
    const file = pickedFile();
    const target = await pick(file);

    await target.discard();

    expect(file.handle.remove).toHaveBeenCalled();
  });
});

describe('holding the archive in memory', () => {
  it('saves it whole, as a ZIP, under its name', async () => {
    const save = vi.fn();
    const target = new MemoryTarget('photos.zip', 'insecure', save);

    await target.write(source([bytes(1, 2), bytes(3)]).open, 3, new AbortController().signal);

    expect(save).toHaveBeenCalledTimes(1);
    const [blob, name] = save.mock.calls[0]! as [Blob, string];
    expect(name).toBe('photos.zip');
    expect(blob.type).toBe('application/zip');
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual([1, 2, 3]);
  });

  it('saves nothing when cancelled', async () => {
    const save = vi.fn();
    const target = new MemoryTarget('photos.zip', 'insecure', save);
    const controller = new AbortController();
    const archive = source([bytes(1), bytes(2), bytes(3)]);
    const open = () => {
      const stream = archive.open();
      controller.abort();
      return stream;
    };

    await expect(target.write(open, 3, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(save).not.toHaveBeenCalled();
    expect(archive.state.cancelled).toBe(true);
  });

  it('saves nothing when the archive fails', async () => {
    const save = vi.fn();
    const target = new MemoryTarget('photos.zip', 'insecure', save);
    const failure = new Error('gone');

    await expect(
      target.write(source([bytes(1)], failure).open, 3, new AbortController().signal)
    ).rejects.toBe(failure);
    expect(save).not.toHaveBeenCalled();
  });
});
