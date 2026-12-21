import { createHash } from "crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from "fs/promises";
import { homedir } from "os";
import { dirname, join } from "path";
import { promisify } from "util";
import { gunzip } from "zlib";

interface RuntimeFile {
  name: string;
  size: number;
  sha256: string;
}

interface RuntimeBundle {
  id: string;
  files: RuntimeFile[];
  payload: string;
}

// Supplied by scripts/build-plugin.mjs. Decode only when starting the service.
declare const __WORKBENCH_RUNTIME__: RuntimeBundle;
const entry = "flowdesk-workbench/server.mjs";
const unpack = promisify(gunzip);
const digest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

async function cacheRoot(home: string): Promise<string> {
  let current = await realpath(home);
  for (const part of [".flowdesk", "workbench", "runtime"]) {
    current = join(current, part);
    try {
      await mkdir(current, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (!(await lstat(current)).isDirectory()) throw new Error("Invalid cache directory");
  }
  return current;
}

// Reject links and unexpected files (including nested node_modules) before Node resolves imports.
async function verify(directory: string, files: RuntimeFile[]): Promise<void> {
  const expected = new Map(files.map(file => [file.name, file]));
  async function visit(prefix: string): Promise<void> {
    for (const item of await readdir(join(directory, prefix), { withFileTypes: true })) {
      const name = prefix + item.name;
      if (item.isDirectory() && files.some(file => file.name.startsWith(name + "/"))) {
        await visit(name + "/");
        continue;
      }
      const file = expected.get(name);
      const path = join(directory, name);
      if (!file || !item.isFile() || (await lstat(path)).size !== file.size || digest(await readFile(path)) !== file.sha256) {
        throw new Error("Invalid runtime file");
      }
      expected.delete(name);
    }
  }
  if (!(await lstat(directory)).isDirectory()) throw new Error("Invalid runtime directory");
  await visit("");
  if (expected.size) throw new Error("Incomplete runtime");
}

async function install(root: string, target: string, bundle: RuntimeBundle): Promise<void> {
  const size = bundle.files.reduce((sum, file) => sum + file.size, 0);
  const bytes = await unpack(Buffer.from(bundle.payload, "base64"), { maxOutputLength: size });
  if (bytes.length !== size) throw new Error("Invalid runtime size");
  const stage = await mkdtemp(join(root, ".stage-"));
  try {
    let offset = 0;
    for (const { name, size } of bundle.files) {
      const path = join(stage, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes.subarray(offset, offset + size), { flag: "wx" });
      offset += size;
    }
    await verify(stage, bundle.files);
    try {
      await rename(stage, target);
    } catch (error) {
      // Another Vault may have published the same content while we were extracting it.
      if (!["ENOTEMPTY", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await verify(target, bundle.files);
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function ensureWorkbenchRuntime(): Promise<string> {
  const bundle = __WORKBENCH_RUNTIME__;
  const { id, files } = bundle;
  if (digest(JSON.stringify(files)) !== id || !files.some(file => file.name === entry)
    || files.some(file => !file.name.split("/").every(part => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part)))) {
    throw new Error("Web 工作台内置文件清单无效。请重新安装 Dashboard 并重新加载插件。");
  }
  try {
    const root = await cacheRoot(homedir());
    const target = join(root, id);
    const existing = await lstat(target).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    if (existing) await verify(target, files);
    else await install(root, target, bundle);
    return join(target, entry);
  } catch {
    throw new Error(`Web 工作台运行文件准备失败。请检查 ~/.flowdesk/workbench/runtime 的权限、链接及磁盘空间。若缓存损坏，请停止相关工作台，移走该目录下的 ${id} 后重试。`);
  }
}
